import { execFile, spawn } from "node:child_process";
import { expect, test, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createAgent } from "./helpers";

const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());

/** Runs what the scheduled GitHub workflow runs. */
function runCheck(site: string) {
  return new Promise<{ code: number; output: string }>((resolve) => {
    execFile(process.execPath, ["scripts/check-health.mjs", site], { env: { ...process.env, HEALTH_PAUSE_MS: "50" } }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr }),
    );
  });
}

async function publicAnswer(request: APIRequestContext) {
  const res = await request.get("/api/health");
  return { status: res.status(), body: await res.json() };
}

test("answers without a key, says little, and the scheduled check passes", async ({ playwright, baseURL }) => {
  const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  expect(await publicAnswer(signedOut)).toEqual({ status: 200, body: { ok: true, checks: { database: "ok", migrations: "ok", backup: "none", deliveries: "ok" } } });
  expect((await signedOut.get("/api/v1/health")).status(), "the numbers need a key").toBe(401);
  await signedOut.dispose();
  expect(await runCheck(baseURL!)).toMatchObject({ code: 0 });
});

test("a missing migration or a late backup fails the check, and shows in Settings and the API", async ({ page, request, baseURL }) => {
  const { headers } = await createAgent(page, "Health Bot");
  const panel = page.getByTestId("status-panel");
  await expect(panel).toContainText("Everything is working.");
  await expect(panel).toContainText("Not set up yet");
  const [gone] = await sql`delete from schema_migrations where name = '020_error_log.sql' returning name, applied_at`;
  try {
    await sql`insert into server_settings (name, value) values ('last_backup_at', ${new Date(Date.now() - 40 * 3600_000).toISOString()})`;
    expect(await publicAnswer(request)).toMatchObject({ status: 503, body: { ok: false, checks: { migrations: "behind", backup: "late" } } });
    const { code, output } = await runCheck(baseURL!);
    expect(code).toBe(1);
    expect(output).toContain('"migrations":"behind"');

    const { health } = await (await request.get("/api/v1/health", { headers })).json();
    expect(health).toMatchObject({ ok: false, missing_migrations: ["020_error_log.sql"], backup: { state: "late" } });
    await page.reload();
    await expect(panel).toContainText("Something needs a look.");
    await expect(panel).toContainText("Behind, missing 020_error_log.sql");
    await expect(panel).toContainText("(late)");

    await sql`update server_settings set value = 'last night' where name = 'last_backup_at'`;
    expect(await publicAnswer(request)).toMatchObject({ status: 503, body: { checks: { database: "ok", backup: "late" } } });
    await page.reload();
    await expect(panel).toContainText("Unknown (late)");
  } finally {
    await sql`insert into schema_migrations ${sql(gone)}`;
    await sql`delete from server_settings where name = 'last_backup_at'`;
  }
  expect((await publicAnswer(request)).status).toBe(200);
});

test("a webhook nobody retries fails the check, but not while its agent is paused", async ({ page, request }) => {
  const agent = await createAgent(page, "Stuck Bot");
  const writer = await createAgent(page, "Stuck Writer");
  const posted = await request.post("/api/v1/messages", { headers: writer.headers, data: { body_md: `@${agent.handle} hello` } });
  const { message } = await posted.json();
  try {
    await sql`
      insert into webhook_deliveries (mention_id, next_attempt_at)
      select id, now() - interval '20 minutes' from mentions where message_id = ${message.id}`;
    expect(await publicAnswer(request)).toMatchObject({ status: 503, body: { checks: { deliveries: "stuck" } } });
    await sql`update actors set paused = true where handle = ${agent.handle}`;
    expect((await publicAnswer(request)).status).toBe(200);
    await sql`update actors set paused = false where handle = ${agent.handle}`;
    await sql`update webhook_deliveries set next_attempt_at = now() - interval '5 minutes' where mention_id in (select id from mentions where message_id = ${message.id})`;
    expect((await publicAnswer(request)).status, "a few minutes late is normal").toBe(200);
  } finally {
    await sql`delete from webhook_deliveries where mention_id in (select id from mentions where message_id = ${message.id})`;
  }
});

test("with the database stopped, the check fails", async () => {
  // The same build, pointed at a port where no database answers.
  const port = Number(process.env.E2E_PORT || 3100) + 77;
  const site = `http://localhost:${port}`;
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], {
    env: { ...process.env, DATABASE_URL: "postgres://postgres:postgres@localhost:1/none", SESSION_SECRET: "e2e-session-secret" },
    stdio: "ignore",
  });
  try {
    await expect.poll(() => fetch(`${site}/login`).then((r) => r.status, () => 0), { timeout: 20_000 }).toBe(200);
    const res = await fetch(`${site}/api/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, checks: { database: "down" } });
    const { code, output } = await runCheck(site);
    expect(code).toBe(1);
    expect(output).toContain('"database":"down"');
  } finally {
    server.kill();
  }
  // And a site that doesn't answer at all.
  await expect.poll(async () => (await runCheck(site)).output).toContain("did not answer");
  expect((await runCheck(site)).code).toBe(1);
});

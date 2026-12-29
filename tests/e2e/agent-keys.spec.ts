// Agent keys: the request limit, end dates, and the history only Tyler sees.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { REQUESTS_PER_MINUTE } from "../../src/lib/repo/request-limit";
import { createAgent, nyDate, revokeAgent } from "./helpers";

const sql = postgres(TEST_DB, { max: 2, onnotice: () => {} });
test.afterAll(async () => {
  await sql.end();
});

const rowOf = (page: Page, handle: string) => page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
const events = (handle: string) => sql<{ action: string; changes: Record<string, { from: string | null; to: string | null }>; via: string; kind: string }[]>`
  select g.action, g.changes, g.via, a.kind from agent_key_events g join actors a on a.id = g.actor_id
  where g.agent_id = (select id from actors where handle = ${handle}) order by g.id`;

test("an agent that uses up its minute gets a 429 over REST and MCP, and has room again after it", async ({ page, request, baseURL }) => {
  const busy = await createAgent(page, "Busy Key");
  const calm = await createAgent(page, "Calm Key");
  const me = (agent = busy) => request.get("/api/v1/me", { headers: agent.headers });
  expect((await me()).status()).toBe(200);
  const setCount = (count: number) => sql`
    update request_counts set count = ${count}, started_at = now() where actor_id = (select id from actors where handle = ${busy.handle})`;

  // Two left, and a burst: exactly two get through.
  await setCount(REQUESTS_PER_MINUTE - 2);
  const burst = await Promise.all(Array.from({ length: 6 }, () => me()));
  expect(burst.map((r) => r.status()).sort()).toEqual([200, 200, 429, 429, 429, 429]);
  const refused = burst.find((r) => r.status() === 429)!;
  expect((await refused.json()).error).toEqual({ code: "rate_limited", message: expect.stringContaining(`${REQUESTS_PER_MINUTE} requests a minute`) });
  const wait = Number(refused.headers()["retry-after"]);
  expect(wait).toBeGreaterThan(0);
  expect(wait).toBeLessThanOrEqual(60);

  // Over MCP it is the same count.
  const mcp = await request.post("/api/mcp", { headers: { ...busy.headers, accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  expect(mcp.status()).toBe(429);
  expect(Number(mcp.headers()["retry-after"])).toBeGreaterThan(0);
  const client = new Client({ name: "orchestra-e2e", version: "1.0.0" });
  await expect(client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), { requestInit: { headers: busy.headers } }))).rejects.toThrow();

  expect((await me(calm)).status(), "another agent has its own count").toBe(200);
  await sql`update request_counts set started_at = now() - interval '61 seconds' where actor_id = (select id from actors where handle = ${busy.handle})`;
  expect((await me()).status()).toBe(200);
});

test("Tyler gives a key an end date, and it stops working after that day", async ({ page, request }) => {
  const agent = await createAgent(page, "Temporary");
  const row = rowOf(page, agent.handle);
  const me = () => request.get("/api/v1/me", { headers: agent.headers });
  const lastDay = nyDate(3);
  await row.getByLabel("Key works through").fill(lastDay);
  await row.getByRole("button", { name: "Save date" }).click();
  await expect(row).toContainText("· works through");
  await page.reload();
  await expect(row.getByLabel("Key works through")).toHaveValue(lastDay);
  expect((await me()).status()).toBe(200);
  // It ends when that day does, in Tyler's time zone.
  const [saved] = await sql`select to_char(k.expires_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') as ends from api_keys k join actors a on a.id = k.actor_id where a.handle = ${agent.handle}`;
  expect(saved.ends).toBe(`${nyDate(4)} 00:00`);

  await sql`update api_keys set expires_at = now() - interval '1 second' where actor_id = (select id from actors where handle = ${agent.handle})`;
  const refused = await me();
  expect(refused.status()).toBe(401);
  expect((await refused.json()).error.code).toBe("unauthorized");
  expect((await request.post("/api/mcp", { headers: agent.headers, data: {} })).status()).toBe(401);
  await page.reload();
  await expect(row).toContainText("Expired");

  // Taking the date off brings it back.
  await row.getByRole("button", { name: "Take date off" }).click();
  await expect(row).not.toContainText("Expired");
  expect((await me()).status()).toBe(200);
});

test("a date that has passed is refused", async ({ page }) => {
  const agent = await createAgent(page, "Too Late");
  const row = rowOf(page, agent.handle);
  await row.getByLabel("Key works through").evaluate((el) => el.removeAttribute("min")); // past what the browser stops
  await row.getByLabel("Key works through").fill(nyDate(-1));
  await row.getByRole("button", { name: "Save date" }).click();
  await expect(row.getByRole("status")).toContainText("Pick today or a later day");
  expect(await events(agent.handle)).toHaveLength(1);
});

test("making, replacing, dating and revoking a key each leave a line that Tyler sees and agents don't", async ({ page, request }) => {
  const reader = await createAgent(page, "Reader");
  const { cursor } = await (await request.get("/api/v1/changes?since=latest", { headers: reader.headers })).json();
  const agent = await createAgent(page, "Watched");
  const row = rowOf(page, agent.handle);
  await row.getByRole("button", { name: "New key" }).click();
  await expect(row.getByTestId("new-api-key")).toBeVisible();
  await row.getByLabel("Key works through").fill(nyDate(10));
  await row.getByRole("button", { name: "Save date" }).click();
  await expect(row).toContainText("· works through");
  await revokeAgent(page, agent.handle);

  const log = await events(agent.handle);
  expect(log.map((e) => e.action)).toEqual(["created", "revoked", "rotated", "updated", "revoked"]);
  expect(log.every((e) => e.kind === "human" && e.via === "web")).toBe(true);
  const [made, , replaced] = log;
  expect(replaced.changes.key).toEqual({ from: made.changes.key.to, to: expect.stringContaining(`orc_${agent.handle}_`) });
  // Only the short start of a key, never the key or its hash.
  const key = agent.headers.authorization.replace("Bearer ", "");
  expect(JSON.stringify(log)).not.toContain(key);
  expect(JSON.stringify(log)).not.toMatch(/[0-9a-f]{64}/);

  const history = row.getByTestId("key-history");
  await history.getByText("Key history").click();
  await expect(history).toContainText(`Tyler made key ${made.changes.key.to}`);
  await expect(history).toContainText(`Tyler replaced key ${made.changes.key.to}`);
  await expect(history).toContainText("Tyler set the key to work through");
  await expect(history.getByText("Tyler ended key")).toHaveCount(2);

  const feed = await request.get(`/api/v1/changes?since=${cursor}`, { headers: reader.headers });
  expect(feed.status()).toBe(200);
  expect((await feed.json()).changes).toEqual([]);
});

test("a new key keeps the end date of the one it replaces, unless that has passed", async ({ page }) => {
  const agent = await createAgent(page, "Contractor");
  const row = rowOf(page, agent.handle);
  await row.getByLabel("Key works through").fill(nyDate(5));
  await row.getByRole("button", { name: "Save date" }).click();
  await expect(row).toContainText("· works through");
  await row.getByRole("button", { name: "New key" }).click();
  await expect(row.getByTestId("new-api-key")).toBeVisible();
  await page.reload();
  await expect(row.getByLabel("Key works through")).toHaveValue(nyDate(5));

  await sql`update api_keys set expires_at = now() - interval '1 second' where revoked_at is null and actor_id = (select id from actors where handle = ${agent.handle})`;
  await page.reload();
  await expect(row).toContainText("Expired");
  await row.getByRole("button", { name: "New key" }).click();
  await expect(row.getByTestId("new-api-key")).toBeVisible();
  await expect(row).not.toContainText("Expired");
  await expect(row).not.toContainText("· works through");
});

test("two new keys asked for at once leave one that works, with the end date", async ({ page }) => {
  const agent = await createAgent(page, "Twice");
  const row = rowOf(page, agent.handle);
  await row.getByLabel("Key works through").fill(nyDate(5));
  await row.getByRole("button", { name: "Save date" }).click();
  await expect(row).toContainText("· works through");
  const [{ id }] = await sql`select id from actors where handle = ${agent.handle}`;
  process.env.DATABASE_URL = TEST_DB;
  const { getOwner, rotateAgentKey } = await import("../../src/lib/repo/actors");
  try {
    const owner = await getOwner();
    await Promise.all([rotateAgentKey(owner, id), rotateAgentKey(owner, id), rotateAgentKey(owner, id)]);
  } finally {
    await globalThis.__orchestraSql?.end();
    globalThis.__orchestraSql = undefined;
  }
  const live = await sql`select expires_at from api_keys where actor_id = ${id} and revoked_at is null`;
  expect(live).toHaveLength(1);
  expect(live[0].expires_at).not.toBeNull();
});

test("a date too far away is refused, and Settings still opens", async ({ page }) => {
  const agent = await createAgent(page, "Forever");
  const row = rowOf(page, agent.handle);
  await row.getByLabel("Key works through").evaluate((el) => el.removeAttribute("max"));
  await row.getByLabel("Key works through").fill("9999-12-31");
  await row.getByRole("button", { name: "Save date" }).click();
  await expect(row.getByRole("status")).toContainText("before 2100");
  await page.reload();
  await expect(row).toBeVisible();
});

test("using a key adds nothing to its history", async ({ page, request }) => {
  const agent = await createAgent(page, "Regular");
  for (let i = 0; i < 3; i++) await request.get("/api/v1/me", { headers: agent.headers });
  expect(await events(agent.handle)).toHaveLength(1);
});

test("a task or doc number too big to exist is a 404, not an error", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Big Numbers");
  for (const kind of ["tasks", "docs"]) {
    for (const n of ["2147483648", "999999999999999", "9007199254740993", "9223372036854775808", "9".repeat(40)]) {
      expect((await request.get(`/api/v1/${kind}/${n}`, { headers })).status(), `${kind}/${n}`).toBe(404);
    }
  }
});

// TEMPORARY: finds out why saving right after a reload was lost on WebKit.
for (const [label, reload, wait] of [["no reload", false, 0], ["reload", true, 0], ["reload and wait", true, 2000]] as const) {
  test(`diag ${label}`, async ({ page }) => {
    const seen: string[] = [];
    page.on("console", (m) => seen.push(`console ${m.text()}`));
    page.on("pageerror", (e) => seen.push(`error ${e.message}`));
    page.on("request", (r) => r.method() === "POST" && seen.push(`POST ${r.url()} ${r.postData()?.slice(0, 600)}`));
    page.on("response", (r) => r.request().method() === "POST" && seen.push(`-> ${r.status()}`));
    page.on("requestfailed", (r) => seen.push(`failed ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
    const agent = await createAgent(page, "Diag");
    const row = rowOf(page, agent.handle);
    const input = row.getByLabel("Key works through");
    await input.fill(nyDate(3));
    await row.getByRole("button", { name: "Save date" }).click();
    await expect(row).toContainText("· works through");
    if (reload) await page.reload();
    await page.waitForTimeout(wait);
    seen.length = 0;
    await input.fill(nyDate(6));
    const before = await input.inputValue();
    await row.getByRole("button", { name: "Save date" }).click();
    await page.waitForTimeout(2500);
    const valid = await input.evaluate((el: HTMLInputElement) => `${el.value} valid=${el.validity.valid} min=${el.min}`);
    console.log(`DIAG ${label}: before=${before} after=${valid} events=${(await events(agent.handle)).length} ${JSON.stringify(seen)}`);
  });
}

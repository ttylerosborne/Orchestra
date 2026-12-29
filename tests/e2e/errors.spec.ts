import { expect, test, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { logError } from "../../src/lib/repo/error-log";
import { createAgent } from "./helpers";

const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());

type Headers = Record<string, string>;
async function errorsFor(request: APIRequestContext, headers: Headers, query = "") {
  const res = await request.get(`/api/v1/errors${query}`, { headers });
  expect(res.status()).toBe(200);
  return (await res.json()).errors as { route: string; status: number; code: string; message: string; source: string; actor: { handle: string } | null }[];
}

/** Makes everything that counts file sizes fail, the way a real fault would. */
async function withBrokenUsage(run: () => Promise<void>) {
  await sql`alter table attachments rename to attachments_away`;
  try {
    await run();
  } finally {
    await sql`alter table attachments_away rename to attachments`;
  }
}

test("a forced error shows on the page and in the API with the right actor", async ({ page, request }) => {
  const agent = await createAgent(page, "Crash Bot");
  const other = await createAgent(page, "Other Bot");
  await withBrokenUsage(async () => {
    expect((await request.get("/api/v1/usage", { headers: agent.headers })).status()).toBe(500);
    await expect.poll(() => errorsFor(request, agent.headers)).toHaveLength(1);
    await page.goto("/settings").catch(() => {}); // the owner's own screen breaks too
    await expect.poll(async () => (await errorsFor(request, agent.headers, "?from=everyone")).some((e) => e.source === "web")).toBe(true);
  });

  const [mine] = await errorsFor(request, agent.headers);
  expect(mine).toMatchObject({ source: "api", route: "GET /api/v1/usage", status: 500, code: "internal", actor: { handle: agent.handle } });
  expect(mine.message).toContain("42P01");
  expect(await errorsFor(request, other.headers), "another agent's own list stays empty").toEqual([]);
  const owners = (await errorsFor(request, other.headers, "?from=everyone")).find((e) => e.source === "web");
  expect(owners).toMatchObject({ route: "GET /settings", status: 500, actor: { handle: "tyler" } });

  await page.goto("/settings");
  await expect(page.getByTestId("status-panel")).toContainText("Everything is working.");
  await page.getByRole("link", { name: /Recent errors/ }).click();
  await expect(page.getByRole("heading", { name: "Recent errors" })).toBeVisible();
  const row = page.getByTestId("error-row").filter({ hasText: "GET /api/v1/usage" }).first();
  await expect(row).toContainText("Crash Bot");
  await expect(row).toContainText("500 internal");
  await expect(page.getByTestId("error-row").filter({ hasText: "GET /settings" }).first()).toContainText("Tyler");
});

test("nothing a caller sent is kept: bodies, queries, ids, field names or keys", async ({ page, request, baseURL }) => {
  const { handle, headers } = await createAgent(page, "Leaky Bot");
  const secret = "zq-secret-91";
  const send = (method: string, path: string, data?: unknown) => request.fetch(path, { method, headers: { ...headers, "content-type": "application/json" }, data: data as string });
  const calls = [
    await send("POST", "/api/v1/tasks", { title: 5, notes_md: secret, [secret]: secret }),
    await send("POST", "/api/v1/tasks", { title: "x", status: secret }),
    await send("POST", "/api/v1/tasks", { title: "x", list_id: secret }),
    await send("POST", "/api/v1/tasks", Buffer.from(`{"password": ${secret}`)),
    await send("GET", `/api/v1/tasks/${secret}`),
    await send("GET", `/api/v1/tasks?status=${secret}&token=${secret}`),
    await send("GET", `/api/v1/docs?cursor=${secret}`),
    await send("POST", "/api/v1/messages", { body_md: `${secret}\u0000` }),
  ];
  for (const res of calls) expect(res.status(), res.url()).toBeGreaterThanOrEqual(400);
  const tool = await request.post("/api/mcp", {
    headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_task", arguments: { task: secret } } },
  });
  expect(tool.status(), `${baseURL}/api/mcp`).toBe(200);

  await expect.poll(() => errorsFor(request, headers)).toHaveLength(calls.length + 1);
  const logged = await errorsFor(request, headers);
  expect(logged.map((e) => e.route)).toContain("GET /api/v1/tasks/:id");
  expect(logged.find((e) => e.source === "mcp")).toMatchObject({ route: "get_task", status: 404, actor: { handle } });

  // The table itself, every column, for everyone.
  const key = headers.authorization.replace("Bearer ", "");
  const everything = JSON.stringify(await sql`select * from error_log`);
  expect(everything).toContain("/api/v1/tasks/:id");
  expect(everything).not.toContain(secret);
  expect(everything).not.toContain(key);
});

test("a call that works, or one without a key, leaves nothing", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Good Bot");
  const [{ n: before }] = await sql`select count(*)::int as n from error_log`;
  expect((await request.get("/api/v1/me", { headers })).status()).toBe(200);
  expect((await request.get("/api/v1/me", { headers: { authorization: "Bearer orc_nope" } })).status()).toBe(401);
  // A failure right after them does arrive, so the count below isn't just early.
  expect((await request.get("/api/v1/tasks/999999", { headers })).status()).toBe(404);
  await expect.poll(async () => (await sql`select count(*)::int as n from error_log`)[0].n).toBe(before + 1);
});

test("keeps 30 days, and at most 100 an hour for each agent", async ({ page, request }) => {
  const { handle, headers } = await createAgent(page, "Busy Bot");
  const fill = (age: string, count: number) => sql`
    insert into error_log (at, source, route, status, code, message, actor_id)
    select now() - ${age}::interval, 'api', 'GET /filler', 404, 'not_found', 'filler', id from actors, generate_series(1, ${count}) where handle = ${handle}`;
  const kept = async () => (await sql`select count(*)::int as n from error_log e join actors a on a.id = e.actor_id where a.handle = ${handle}`)[0].n;
  const fail = async () => expect((await request.get("/api/v1/tasks/999999", { headers })).status()).toBe(404);

  await fill("31 days", 3);
  expect(await errorsFor(request, headers), "an old one is never shown, even before it is trimmed").toEqual([]);
  await fill("2 hours", 5);
  await fill("1 minute", 99);
  await fail();
  await expect.poll(kept, "the three old ones are gone").toBe(105);

  await fail();
  await page.waitForTimeout(500);
  expect(await kept()).toBe(105);

  // Pages, newest first, on the screen too.
  const first = await (await request.get("/api/v1/errors?limit=60", { headers })).json();
  const second = await (await request.get(`/api/v1/errors?limit=60&cursor=${first.next_cursor}`, { headers })).json();
  expect([first.errors.length, second.errors.length, second.next_cursor]).toEqual([60, 45, null]);
  expect(new Set([...first.errors, ...second.errors].map((e: { id: number }) => e.id)).size).toBe(105);
  await page.goto("/settings/errors");
  await expect(page.getByTestId("error-row")).toHaveCount(50);
  await page.getByRole("link", { name: "Older" }).click();
  await expect(page).toHaveURL(/cursor=/);
  await expect(page.getByTestId("error-row").first()).toBeVisible();
  await sql`delete from error_log where message = 'filler'`;
});

test("an agent's own mistakes can't hide a fault of Orchestra's", async ({ page, request }) => {
  const { handle, headers } = await createAgent(page, "Loop Bot");
  await sql`
    insert into error_log (source, route, status, code, message, actor_id)
    select 'api', 'GET /filler', 404, 'not_found', 'filler', id from actors, generate_series(1, 100) where handle = ${handle}`;
  await withBrokenUsage(async () => {
    expect((await request.get("/api/v1/usage", { headers })).status()).toBe(500);
  });
  await expect.poll(async () => (await errorsFor(request, headers)).filter((e) => e.status === 500).length).toBe(1);
  await sql`delete from error_log where message = 'filler'`;
});

test("noise with nobody signed in is kept short, for each route", async () => {
  process.env.DATABASE_URL = TEST_DB;
  const count = async (route: string) => (await sql`select count(*)::int as n from error_log where actor_id is null and route = ${route}`)[0].n;
  try {
    for (let i = 0; i < 25; i++) await logError(new Error("noise"), { source: "web", route: "POST /noisy", actor: null });
    await logError(new Error("real"), { source: "web", route: "GET /quiet", actor: null });
    expect([await count("POST /noisy"), await count("GET /quiet")]).toEqual([20, 1]);
  } finally {
    await sql`delete from error_log where route in ('POST /noisy', 'GET /quiet')`;
    await globalThis.__orchestraSql?.end();
    globalThis.__orchestraSql = undefined;
  }
});

test("a cut-off link to older errors starts at the newest again", async ({ page }) => {
  await page.goto("/settings/errors?cursor=zzz");
  await expect(page).toHaveURL(/\/settings\/errors$/);
  await expect(page.getByRole("heading", { name: "Recent errors" })).toBeVisible();
});

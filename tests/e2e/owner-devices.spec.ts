// Tyler's own devices, like the iPhone app: the password once, then a token that works until it is revoked.
import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB, TEST_PASSWORD } from "../../playwright.config";
import { LOGIN_MAX_PER_IP } from "@/lib/repo/auth";
import { activitySchema } from "@/lib/openapi/shared";
import { createAgent, unique } from "./helpers";

const SIGNED_OUT = { cookies: [], origins: [] };

let api: APIRequestContext;
let sql: postgres.Sql;

test.beforeAll(async ({ playwright, baseURL }) => {
  // Signed out, so the owner's cookie can't be what lets a call through.
  api = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT });
  sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
});
test.afterAll(async () => {
  await sql`update owner_devices set revoked_at = now() where revoked_at is null`; // so Settings stays short for other tests
  await api.dispose();
  await sql.end();
});

async function signIn(name = unique("Test iPhone")) {
  const res = await api.post("/api/device", { data: { password: TEST_PASSWORD, name } });
  expect(res.status()).toBe(201);
  const { token, device } = (await res.json()) as { token: string; device: { id: string; name: string } };
  return { id: device.id, name, token, headers: { authorization: `Bearer ${token}` } };
}

/** A browser that holds the cookie a device got for its token, like the web view in the app. */
async function openApp(browser: Browser, baseURL: string | undefined, headers: Record<string, string>) {
  const ctx = await browser.newContext({ baseURL, storageState: SIGNED_OUT });
  const res = await ctx.request.post("/api/device/session", { headers });
  expect(res.status()).toBe(204);
  return ctx;
}

const me = async (headers: Record<string, string>) => (await api.get("/api/v1/me", { headers })).status();

test("the password gives a token that acts as Tyler, and history names the device", async ({ page }) => {
  const phone = await signIn();
  expect((await (await api.get("/api/v1/me", { headers: phone.headers })).json()).actor).toMatchObject({ kind: "human", display_name: "Tyler" });

  const title = unique("From the phone");
  const task = await (await api.post("/api/v1/tasks", { headers: phone.headers, data: { title } })).json();
  const { activity } = await (await api.get(`/api/v1/tasks/${task.task.id}/activity`, { headers: phone.headers })).json();
  expect(activity).toHaveLength(1);
  expect(activitySchema.parse(activity[0])).toMatchObject({ action: "created", via: "api", device: phone.name, actor: { kind: "human", display_name: "Tyler" } });

  await page.goto(`/tasks/${task.task.id}`);
  await expect(page.getByTestId("history-item")).toContainText(`Tyler created this task on ${phone.name}`);
});

test("a change by an agent, or by Tyler in a browser, names no device", async ({ page }) => {
  await signIn(); // one being signed in must not rub off on others
  const agent = await createAgent(page, "No Device");
  const { task } = await (await api.post("/api/v1/tasks", { headers: agent.headers, data: { title: unique("By an agent") } })).json();
  await page.goto(`/tasks/${task.id}`);
  await page.getByLabel("Task title", { exact: true }).fill(unique("By hand"));
  await page.getByLabel("Task title", { exact: true }).press("Enter");
  await expect(page.getByTestId("history-item")).toHaveCount(2);
  const { activity } = await (await api.get(`/api/v1/tasks/${task.id}/activity`, { headers: agent.headers })).json();
  expect(activity.map((a: { via: string; device: string | null }) => [a.via, a.device])).toEqual([["web", null], ["api", null]]);
});

test("only a hash of the token is kept", async () => {
  const phone = await signIn();
  const [row] = await sql`select * from owner_devices where id = ${phone.id}`;
  expect(JSON.stringify(row)).not.toContain(phone.token);
});

test("bad sign-ins are refused and make no device", async () => {
  const count = async () => (await sql`select count(*)::int as n from owner_devices`)[0].n;
  const before = await count();
  const wrong = await api.post("/api/device", { data: { password: "not-it", name: "Thief" } });
  expect(wrong.status()).toBe(401);
  expect((await wrong.json()).error.code).toBe("wrong_password");
  for (const data of [{}, { password: TEST_PASSWORD }, { password: TEST_PASSWORD, name: " " }, { password: TEST_PASSWORD, name: "x".repeat(61) }, { password: "", name: "x" }, { password: TEST_PASSWORD, name: "a\u0000b" }]) {
    const res = await api.post("/api/device", { data });
    expect(res.status(), JSON.stringify(data)).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_request");
  }
  const broken = await api.post("/api/device", { headers: { "content-type": "application/json" }, data: Buffer.from("{oops") });
  expect([broken.status(), (await broken.json()).error.code]).toEqual([400, "invalid_json"]);
  expect(await count()).toBe(before);
});

test("tries count toward the same limit as the sign-in page", async ({ browser, baseURL }) => {
  const ip = "198.51.100.77";
  const headers = { "x-forwarded-for": ip };
  try {
    for (let i = 0; i < LOGIN_MAX_PER_IP; i++) {
      expect((await api.post("/api/device", { headers, data: { password: "guess", name: "x" } })).status()).toBe(401);
    }
    // Even with the right password now, here and on the page.
    const res = await api.post("/api/device", { headers, data: { password: TEST_PASSWORD, name: "x" } });
    expect([res.status(), (await res.json()).error.code]).toEqual([429, "rate_limited"]);
    const ctx = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: headers });
    const page = await ctx.newPage();
    await page.goto("/login");
    await page.getByLabel("Password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Too many tries")).toBeVisible();
    await ctx.close();
  } finally {
    await sql`delete from login_attempts where ip = ${ip}`;
  }
});

test("a token opens the screens, and revoking it in Settings ends both", async ({ page, browser, baseURL }) => {
  const phone = await signIn();
  const other = await signIn();
  const app = await openApp(browser, baseURL, phone.headers);
  const screen = await app.newPage();
  await screen.goto("/");
  await expect(screen.getByRole("heading", { name: "Today", exact: true })).toBeVisible();

  await page.goto("/settings");
  const row = page.getByTestId("owner-device").filter({ hasText: phone.name });
  await expect(row).toContainText("Last used");
  await row.getByRole("button", { name: `Revoke ${phone.name}` }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId("owner-device").filter({ hasText: other.name })).toBeVisible();

  expect(await me(phone.headers)).toBe(401);
  expect((await api.post("/api/device/session", { headers: phone.headers })).status()).toBe(401);
  await screen.goto("/settings");
  await expect(screen).toHaveURL(/\/login/);
  expect(await me(other.headers), "the other device stays signed in").toBe(200);
  await app.close();
});

test("opening a screen counts as using the device", async ({ browser, baseURL }) => {
  const phone = await signIn();
  const app = await openApp(browser, baseURL, phone.headers);
  await sql`update owner_devices set last_used_at = now() - interval '20 days' where id = ${phone.id}`;
  await (await app.newPage()).goto("/");
  const [{ fresh }] = await sql`select last_used_at > now() - interval '1 minute' as fresh from owner_devices where id = ${phone.id}`;
  expect(fresh).toBe(true);
  await app.close();
});

test("pausing the agents doesn't empty Tyler's own inbox", async ({ page }) => {
  const phone = await signIn();
  const agent = await createAgent(page, "Said Something");
  const body_md = unique("@tyler the import failed");
  await api.post("/api/v1/messages", { headers: agent.headers, data: { body_md } });
  await sql`insert into server_settings (name, value) values ('agents_paused', 'true') on conflict (name) do update set value = 'true'`;
  try {
    const inbox = await (await api.get("/api/v1/inbox?limit=200", { headers: phone.headers })).json();
    expect(inbox.agents_paused).toBe(false);
    expect(inbox.mentions.map((m: { message: { body_md: string } }) => m.message.body_md)).toContain(body_md);
  } finally {
    await sql`delete from server_settings where name = 'agents_paused'`;
  }
});

test("signing out inside the app signs the device out", async ({ browser, baseURL }) => {
  const phone = await signIn();
  const app = await openApp(browser, baseURL, phone.headers);
  const screen = await app.newPage();
  await screen.goto("/settings");
  await screen.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(screen).toHaveURL(/\/login/);
  expect(await me(phone.headers)).toBe(401);
  await app.close();
});

test("a device can sign itself out, and only itself", async () => {
  const phone = await signIn();
  const other = await signIn();
  expect((await api.delete("/api/device", { headers: phone.headers })).status()).toBe(204);
  expect(await me(phone.headers)).toBe(401);
  expect((await api.delete("/api/device", { headers: phone.headers })).status()).toBe(401);
  expect(await me(other.headers)).toBe(200);
});

test("a token left unused for 90 days stops working, and using it keeps it going", async ({ page }) => {
  const phone = await signIn();
  await sql`update owner_devices set last_used_at = now() - interval '89 days' where id = ${phone.id}`;
  expect(await me(phone.headers)).toBe(200);
  const [{ fresh }] = await sql`select last_used_at > now() - interval '1 minute' as fresh from owner_devices where id = ${phone.id}`;
  expect(fresh).toBe(true);
  await sql`update owner_devices set last_used_at = now() - interval '91 days' where id = ${phone.id}`;
  expect(await me(phone.headers)).toBe(401);
  await page.goto("/settings");
  await expect(page.getByTestId("owner-devices")).toBeVisible();
  await expect(page.getByTestId("owner-device").filter({ hasText: phone.name })).toHaveCount(0);
});

test("an agent key can't act as a device, and a device token isn't an agent", async ({ page }) => {
  const agent = await createAgent(page, "Not A Phone");
  for (const headers of [agent.headers, undefined, { authorization: "Bearer ord_made_up" }]) {
    expect((await api.post("/api/device/session", { headers })).status()).toBe(401);
    expect((await api.delete("/api/device", { headers })).status()).toBe(401);
  }
  const phone = await signIn();
  const mcp = await api.post("/api/mcp", { headers: phone.headers, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  expect(mcp.status()).toBe(401);
  const { task } = await (await api.post("/api/v1/tasks", { headers: phone.headers, data: { title: unique("Ask") } })).json();
  const ask = await api.post("/api/v1/requests", { headers: phone.headers, data: { kind: "decide", question: "Shall I?", about_type: "task", about_id: task.id } });
  expect(ask.status(), "Tyler doesn't ask himself").toBe(400);
});

// Mentions that start a Claude Code routine. A small local server stands in for Claude's API, and an MCP client for the run.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createAgent, revokeAgent } from "./helpers";
import { signInApp } from "./oauth-helpers";
import { closeReceivers, receiver } from "./webhook-receiver";

const TOKEN = "sk-ant-oat01-e2e-token-1234567890";
const RUN = "https://claude.ai/code/session_e2e";
const STARTED = { status: 200, json: { type: "routine_fire", claude_code_session_id: "session_e2e", claude_code_session_url: RUN } };
const sql = postgres(TEST_DB, { max: 2, onnotice: () => {} });

test.afterEach(closeReceivers);
test.afterAll(() => sql.end());

const rowOf = (page: Page, handle: string) => page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
const fireUrl = (hook: { url: string }, id = "trig_e2e") => hook.url.replace("/hook", `/v1/claude_code/routines/${id}/fire`);

async function useRoutine(page: Page, handle: string, url: string, token = TOKEN) {
  const row = rowOf(page, handle);
  await row.getByText("How it gets triggered").click();
  await row.getByRole("radio", { name: "Claude routine" }).check();
  await row.getByLabel("Fire URL").fill(url);
  await row.getByLabel("Token").fill(token);
  await row.getByRole("button", { name: "Save trigger" }).click();
  await expect(row.getByRole("button", { name: "Start a test run" })).toBeVisible();
  return row;
}

async function mentionInFeed(page: Page, handle: string, text: string) {
  await page.goto("/feed");
  await page.getByLabel("Message", { exact: true }).fill(`@${handle} ${text} `);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.getByTestId("message").filter({ hasText: text });
  await expect(message).toBeVisible();
  return message;
}

const mentionOf = async (handle: string) =>
  (await sql`
    select n.id, n.status, n.attempts, n.last_error, d.status as delivery, d.run_url
    from mentions n join actors a on a.id = n.actor_id left join webhook_deliveries d on d.mention_id = n.id where a.handle = ${handle}`)[0];

test("a mention starts the routine, and the run's answer closes it", async ({ page, baseURL }) => {
  const claude = await receiver(STARTED);
  const agent = await createAgent(page, "Claude");
  const row = await useRoutine(page, agent.handle, fireUrl(claude));
  await expect(row.getByTestId("agent-trigger")).toContainText("Claude routine · not triggered yet");

  const text = `private words ${agent.handle}`;
  await mentionInFeed(page, agent.handle, text);
  await expect.poll(() => claude.received.length).toBe(1);
  const [{ headers, body }] = claude.received;
  expect(headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, "anthropic-version": "2023-06-01" });
  expect(headers["webhook-signature"]).toBeUndefined();
  await expect.poll(async () => (await mentionOf(agent.handle)).status).toBe("delivered");
  const mention = await mentionOf(agent.handle);
  expect(mention).toMatchObject({ attempts: 1, last_error: null, delivery: "delivered", run_url: RUN });
  // Only ids leave Orchestra. The run reads the message with its own key.
  expect(body).not.toContain("private words");
  expect(JSON.parse(body).text).toContain(`mention_id: ${mention.id}`);

  // What the instructions tell the run to do.
  const run = new Client({ name: "orchestra-e2e", version: "1.0.0" });
  await run.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), { requestInit: { headers: agent.headers } }));
  type Claim = { changed: boolean; mention: { message: { id: string; body_md: string } } };
  const claim = async () => (await run.callTool({ name: "ack_mention", arguments: { mention_id: mention.id, status: "seen" } })).structuredContent as Claim;
  // Two runs for the same mention, as after a repeated start: only one gets it.
  const claims = await Promise.all([claim(), claim()]);
  expect(claims.map((c) => c.changed).sort()).toEqual([false, true]);
  const [{ mention: mine }] = claims;
  expect(mine.message.body_md).toContain(text);
  expect((await mentionOf(agent.handle)).status).toBe("seen");
  await run.callTool({ name: "post_message", arguments: { body_md: `Here you go ${agent.handle}`, reply_to_id: mine.message.id } });
  await run.close();

  await page.goto("/feed");
  await expect(page.getByText(`Here you go ${agent.handle}`)).toBeVisible();
  await expect(page.getByTestId("mention-state").filter({ hasText: `@${agent.handle} replied` })).toBeVisible();
  const history = await sql`
    select g.via, a.handle from activity_log g join actors a on a.id = g.actor_id where g.entity_id = ${mention.id} and g.changes->'status'->>'to' in ('seen', 'replied')`;
  expect(history.map((h) => [h.via, h.handle])).toEqual([["mcp", agent.handle], ["mcp", agent.handle]]);

  await page.goto("/settings");
  await expect(row.getByTestId("agent-trigger")).toContainText("last triggered");
  await expect(row.getByRole("link", { name: "Open that run" })).toHaveAttribute("href", RUN);
});

test("a Claude that signed in is started without a key, until it is disconnected", async ({ page, request, baseURL }) => {
  const claude = await receiver(STARTED);
  const agent = await createAgent(page, "Claude");
  await signInApp(page, request, baseURL!, agent.handle);
  await page.goto("/settings");
  const row = await useRoutine(page, agent.handle, fireUrl(claude));
  await revokeAgent(page, agent.handle);
  await mentionInFeed(page, agent.handle, `keyless ${agent.handle}`);
  await expect.poll(() => claude.received.length).toBe(1);

  await page.goto("/settings");
  await row.getByRole("button", { name: "Disconnect" }).click();
  await expect(row.getByTestId("connected-app")).toHaveCount(0);
  await row.getByText("How it gets triggered").click();
  await row.getByRole("button", { name: "Start a test run" }).click();
  await expect(row.getByText(/no active key and Claude isn't connected/)).toBeVisible();
  expect(claude.received).toHaveLength(1);
});

test("a refused token shows as failed in the feed at once, with the reason", async ({ page }) => {
  const claude = await receiver({ status: 401, json: { type: "error", error: { type: "authentication_error", message: "token does not match" } } });
  const agent = await createAgent(page, "Claude");
  await useRoutine(page, agent.handle, fireUrl(claude));
  await mentionInFeed(page, agent.handle, `hello ${agent.handle}`);
  await expect.poll(async () => (await mentionOf(agent.handle)).status).toBe("failed");
  expect(await mentionOf(agent.handle)).toMatchObject({ attempts: 1, delivery: "failed", run_url: null });
  await page.goto("/feed");
  await page.getByRole("button", { name: `@${agent.handle} failed` }).click();
  await expect(page.getByText(/Make a new one in the routine and save it in Settings \(token does not match\)/)).toBeVisible();
  await page.goto("/settings");
  await expect(rowOf(page, agent.handle).getByTestId("agent-trigger")).toContainText("last trigger failed");
});

test("a reached limit is tried again later", async ({ page }) => {
  const claude = await receiver(429);
  const agent = await createAgent(page, "Claude");
  await useRoutine(page, agent.handle, fireUrl(claude));
  await mentionInFeed(page, agent.handle, `hello ${agent.handle}`);
  await expect.poll(async () => (await mentionOf(agent.handle)).last_error).toBe("Claude's limit on starting routines was reached");
  expect(await mentionOf(agent.handle)).toMatchObject({ status: "pending", attempts: 1, delivery: "pending" });
});

test("Tyler starts a test run, and it posts nothing", async ({ page }) => {
  const claude = await receiver(STARTED, 404);
  const agent = await createAgent(page, "Claude");
  const row = await useRoutine(page, agent.handle, fireUrl(claude));
  await row.getByRole("button", { name: "Start a test run" }).click();
  await expect(row.getByText(/^It worked: the run started in /)).toBeVisible();
  await expect(row.getByRole("link", { name: "Open the run" })).toHaveAttribute("href", RUN);
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches))
    for (const target of [row.getByRole("link", { name: "Open the run" }), row.getByText("Instructions for the routine")])
      expect((await target.boundingBox())!.height, "big enough to tap").toBeGreaterThanOrEqual(43.9);
  expect(JSON.parse(claude.received[0].body).text).toMatch(/^test: true/);
  expect(await mentionOf(agent.handle)).toBeUndefined();

  await row.getByRole("button", { name: "Start a test run" }).click();
  await expect(row.getByText(/^Failed: Claude can't find the routine/)).toBeVisible();
  await row.getByText("Instructions for the routine").click();
  await expect(row.getByTestId("routine-prompt")).toContainText(`You are @${agent.handle} in Orchestra`);
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="agent-row"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await expect(row.getByTestId("routine-prompt")).toHaveAttribute("tabindex", "0"); // to scroll it with the keyboard
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the token is never shown again, and only goes with its own routine", async ({ page }) => {
  const claude = await receiver(STARTED);
  const agent = await createAgent(page, "Claude");
  const row = await useRoutine(page, agent.handle, fireUrl(claude));
  await expect(row.getByLabel("Token")).toHaveValue("");
  const reload = await page.goto("/settings");
  expect(await reload!.text()).not.toContain(TOKEN);

  // Away and back without typing it again.
  await row.getByText("How it gets triggered").click();
  await row.getByRole("radio", { name: "Manual" }).check();
  await row.getByRole("button", { name: "Save trigger" }).click();
  await expect(row.getByTestId("agent-trigger")).toContainText("Manual");
  await row.getByRole("radio", { name: "Claude routine" }).check();
  await row.getByRole("button", { name: "Save trigger" }).click();
  await row.getByRole("button", { name: "Start a test run" }).click();
  await expect(row.getByText(/^It worked/)).toBeVisible();
  expect(claude.received[0].headers.authorization).toBe(`Bearer ${TOKEN}`);

  // Another routine needs its own token. The browser asks for it, and so does the server.
  await row.getByLabel("Fire URL").fill(fireUrl(claude, "trig_other"));
  await expect(row.getByLabel("Token")).toHaveAttribute("required", "");
  await row.getByLabel("Token").evaluate((el) => el.removeAttribute("required"));
  await row.getByRole("button", { name: "Save trigger" }).click();
  await expect(row.getByText("Paste the routine's token too")).toBeVisible();
  const [saved] = await sql`select routine_url from actors where handle = ${agent.handle}`;
  expect(saved.routine_url).toBe(fireUrl(claude));
});

test("replacing a key gives a command that replaces the connection too", async ({ page }) => {
  const agent = await createAgent(page, "Claude");
  await page.reload();
  const row = rowOf(page, agent.handle);
  await row.getByRole("button", { name: "New key" }).click();
  await row.getByText("Connect Claude with this key").click();
  await expect(row.getByTestId("claude-code-command")).toHaveText(/^claude mcp remove --scope user orchestra; claude mcp add /);
});

test("a new key still shows when the form is sent before the page's code has loaded", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await held;
    await route.continue();
  });
  const handle = `early${Date.now().toString(36)}`;
  await page.goto("/settings", { waitUntil: "commit" });
  await page.getByLabel("Agent name").fill("Claude");
  await page.getByLabel("Agent handle").fill(handle);
  await page.getByRole("button", { name: "Add agent" }).click();
  await expect(page.getByTestId("new-api-key")).toHaveCount(0);
  release();
  await expect(page.getByTestId("new-api-key")).toHaveText(new RegExp(`^orc_${handle}_`));
});

test("a new key comes with the command that connects Claude Code", async ({ page, baseURL }) => {
  const agent = await createAgent(page, "Claude");
  await page.getByText("Connect Claude with this key").click();
  const key = agent.headers.authorization.slice("Bearer ".length);
  await expect(page.getByTestId("claude-code-command")).toHaveText(
    `claude mcp add --transport http --scope user orchestra ${baseURL}/api/mcp --header "Authorization: Bearer ${key}"`,
  );
});

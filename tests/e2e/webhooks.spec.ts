import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { newWebhookSecret, verifyWebhook, type WebhookHeaders } from "../../src/lib/webhook-signature";
import { createAgent, revokeAgent } from "./helpers";
import { closeReceivers, receiver } from "./webhook-receiver";

const CRON_KEY = "e2e-cron-key";
const sql = postgres(TEST_DB, { max: 2, onnotice: () => {} });

type Agent = Awaited<ReturnType<typeof createAgent>>;

test.beforeAll(async () => {
  await sql`insert into server_settings (name, value) values ('cron_key', ${CRON_KEY}) on conflict (name) do update set value = excluded.value`;
});
test.afterEach(closeReceivers);
test.afterAll(() => sql.end());

/** An agent in webhook mode. triggers.spec.ts does this on the Settings screen. */
async function webhookAgent(page: Page, url: string) {
  const agent = await createAgent(page, "Hooked");
  const secret = newWebhookSecret();
  await sql`update actors set trigger_mode = 'webhook', webhook_url = ${url}, webhook_secret = ${secret} where handle = ${agent.handle}`;
  return { ...agent, secret };
}

async function post(request: APIRequestContext, agent: Agent, body_md: string, reply_to_id?: string) {
  const res = await request.post("/api/v1/messages", { headers: agent.headers, data: { body_md, reply_to_id } });
  expect(res.status()).toBe(201);
  return (await res.json()).message as { id: string };
}

const runCron = (request: APIRequestContext, key = CRON_KEY) => request.post("/api/cron/webhooks", { headers: { authorization: `Bearer ${key}` } });

async function mention(messageId: string) {
  const [row] = await sql`
    select n.id, n.status, n.attempts, n.last_error, n.delivered_at is not null as delivered, d.status as delivery,
      round(extract(epoch from d.next_attempt_at - now()))::int as wait
    from mentions n join webhook_deliveries d on d.mention_id = n.id where n.message_id = ${messageId}`;
  return row;
}

/** Skips the wait for the next try, then runs the job that the database calls every minute. */
async function retryNow(request: APIRequestContext, messageId: string) {
  await sql`update webhook_deliveries set next_attempt_at = now() where mention_id = (select id from mentions where message_id = ${messageId})`;
  expect((await runCron(request)).status()).toBe(200);
}

test("a mention is sent to the agent straight away, signed, and its reply closes it", async ({ page, request }) => {
  const hook = await receiver(200);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const task = (await (await request.post("/api/v1/tasks", { headers: asker.headers, data: { title: "Webhook task" } })).json()).task;

  const message = await post(request, asker, `@${agent.handle} please look at #${task.number}`);
  await expect.poll(() => hook.received.length).toBe(1);
  const [{ headers, body }] = hook.received;
  expect(verifyWebhook(agent.secret, headers as WebhookHeaders & typeof headers, body)).toBe(true);
  expect(body).not.toContain(agent.secret);
  expect(JSON.parse(body)).toMatchObject({
    type: "mention.created",
    data: {
      url: expect.stringMatching(new RegExp(`^https?://.+/feed#m-${message.id}$`)),
      message: { id: message.id, author: { handle: asker.handle } },
      reply_to: null,
      tasks: [{ number: task.number, title: "Webhook task", status: "todo", url: expect.stringMatching(/\/tasks\/\d+$/) }],
    },
  });
  await expect.poll(async () => (await mention(message.id)).status).toBe("delivered");
  expect(await mention(message.id)).toMatchObject({ attempts: 1, last_error: null, delivered: true, delivery: "delivered" });
  expect(JSON.parse(body).data.mention_id).toBe((await mention(message.id)).id);

  const answer = await post(request, agent, `@${asker.handle} done`, message.id);
  expect((await mention(message.id)).status).toBe("replied");
  // The asker isn't in webhook mode, so nothing is queued for it.
  expect(await sql`select 1 from webhook_deliveries d join mentions n on n.id = d.mention_id where n.message_id = ${answer.id}`).toHaveLength(0);

  // History says the server did it, on behalf of whoever wrote the mention.
  const history = await sql`
    select g.via, a.handle, g.changes->'status'->>'to' as status from activity_log g join actors a on a.id = g.actor_id
    where g.entity_id = ${(await mention(message.id)).id} order by g.id`;
  expect(history.map((h) => [h.via, h.handle, h.status])).toEqual([
    ["api", asker.handle, null],
    ["system", asker.handle, "delivered"],
    ["api", agent.handle, "replied"],
  ]);
});

test("Tyler's answer to a question is sent to the agent that asked", async ({ page, request }) => {
  const hook = await receiver(200);
  const agent = await webhookAgent(page, hook.url);
  const { task } = await (await request.post("/api/v1/tasks", { headers: agent.headers, data: { title: "Pick a paint" } })).json();
  const data = { kind: "decide", question: "Which color?", choices: ["Red", "Blue"], about_type: "task", about_id: task.id };
  const { request: asked } = await (await request.post("/api/v1/requests", { headers: agent.headers, data })).json();
  await page.goto(`/tasks/${task.id}`);
  await page.getByRole("button", { name: "Blue" }).click();
  await expect.poll(() => hook.received.length).toBe(1);
  const { message } = JSON.parse(hook.received[0].body).data;
  expect(message).toMatchObject({ request_id: asked.id, author: { kind: "human" }, body_md: `@${agent.handle} Blue\n\n> Which color?` });
});

test("a paused agent gets neither a waiting retry nor its inbox, until it is resumed", async ({ page, request }) => {
  const hook = await receiver(500, 200);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const message = await post(request, asker, `@${agent.handle} hello`);
  await expect.poll(async () => (await mention(message.id)).last_error).toBe("The receiver answered 500");
  const waiting = async () => (await (await request.get("/api/v1/inbox", { headers: agent.headers })).json()).mentions.length;
  expect(await waiting()).toBe(1);

  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${agent.handle}` });
  await expect(row.getByTestId("agent-trigger")).toContainText(/last webhook failed .+ \(The receiver answered 500\)/);
  await row.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(row.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  await retryNow(request, message.id);
  expect(hook.received).toHaveLength(1);
  expect(await waiting()).toBe(0);

  // It can't wake anyone else either.
  const outgoing = await post(request, agent, `@${asker.handle} hi`);
  const [held] = await sql`select status, last_error from mentions where message_id = ${outgoing.id}`;
  expect(held).toEqual({ status: "held", last_error: `@${agent.handle} is paused` });

  // Resuming sends it at once, without the every-minute job.
  await row.getByRole("button", { name: "Resume", exact: true }).click();
  await expect.poll(() => hook.received.length).toBe(2);
  await expect.poll(async () => (await mention(message.id)).status).toBe("delivered");
});

test("a retry waits while the agent that wrote the mention is paused", async ({ page, request }) => {
  const hook = await receiver(500, 200);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Runaway");
  const message = await post(request, asker, `@${agent.handle} hello`);
  await expect.poll(async () => (await mention(message.id)).last_error).toBe("The receiver answered 500");
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${asker.handle}` });
  await row.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(row.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  await retryNow(request, message.id);
  expect(hook.received).toHaveLength(1);
  await row.getByRole("button", { name: "Resume", exact: true }).click();
  await expect.poll(() => hook.received.length).toBe(2);
});

test("Settings still shows a failed webhook after the agent answered another way", async ({ page, request }) => {
  const hook = await receiver(500);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const message = await post(request, asker, `@${agent.handle} hello`);
  await expect.poll(async () => (await mention(message.id)).last_error).toBe("The receiver answered 500");
  await post(request, agent, "done", message.id);
  await retryNow(request, message.id);
  expect((await mention(message.id)).delivery).toBe("cancelled");
  await page.goto("/settings");
  await expect(page.getByTestId("agent-row").filter({ hasText: `@${agent.handle}` })).toContainText(/last webhook failed .+ \(The receiver answered 500\)/);
});

test("a failed delivery is tried again and keeps its id", async ({ page, request }) => {
  const hook = await receiver(500, 302, 204);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const message = await post(request, asker, `@${agent.handle} hello`);

  await expect.poll(async () => (await mention(message.id)).last_error).toBe("The receiver answered 500");
  const waiting = await mention(message.id);
  expect(waiting).toMatchObject({ status: "pending", attempts: 1, delivery: "pending", delivered: false });
  expect(waiting.wait).toBeGreaterThan(50);
  expect(waiting.wait).toBeLessThanOrEqual(60);

  // Not due yet, so the job leaves it alone.
  await runCron(request);
  expect(hook.received).toHaveLength(1);

  // A redirect is not followed: the message only goes to the address the owner entered.
  await retryNow(request, message.id);
  expect(await mention(message.id)).toMatchObject({ status: "pending", attempts: 2, last_error: "The receiver answered 302" });
  expect(hook.received).toHaveLength(2);

  await retryNow(request, message.id);
  expect(await mention(message.id)).toMatchObject({ status: "delivered", attempts: 3, last_error: null, delivery: "delivered" });
  expect(new Set(hook.received.map((r) => r.headers["webhook-id"])).size).toBe(1);
  for (const r of hook.received) expect(verifyWebhook(agent.secret, r.headers as WebhookHeaders & typeof r.headers, r.body)).toBe(true);
});

test("after six failures the mention is marked failed and stays in the inbox", async ({ page, request }) => {
  const hook = await receiver(200);
  const dead = hook.url;
  closeReceivers(); // nothing listens on that port any more
  const agent = await webhookAgent(page, dead);
  const asker = await createAgent(page, "Asker");
  const message = await post(request, asker, `@${agent.handle} anyone there?`);
  await expect.poll(async () => (await mention(message.id)).last_error).toBe("Could not connect (ECONNREFUSED)");

  for (const attempts of [2, 3, 4, 5]) {
    await retryNow(request, message.id);
    expect(await mention(message.id)).toMatchObject({ status: "pending", attempts });
  }
  await retryNow(request, message.id);
  expect(await mention(message.id)).toMatchObject({ status: "failed", attempts: 6, delivery: "failed" });
  await retryNow(request, message.id);
  expect((await mention(message.id)).attempts).toBe(6);

  const inbox = await (await request.get("/api/v1/inbox", { headers: agent.headers })).json();
  expect(inbox.mentions).toMatchObject([{ status: "failed", attempts: 6, last_error: "Could not connect (ECONNREFUSED)" }]);
});

test("a receiver that never answers doesn't hold up posting, on the screen or the API", async ({ page, request }) => {
  const hook = await receiver("hang");
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");

  const started = Date.now();
  const message = await post(request, asker, `@${agent.handle} from the API`);
  await page.goto("/feed");
  await page.getByLabel("Message", { exact: true }).fill(`@${agent.handle} from the screen `);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("from the screen")).toBeVisible();
  // The receiver gets 10 seconds to answer. Both posts are done well before that.
  expect(Date.now() - started).toBeLessThan(8_000);
  await expect.poll(() => hook.received.length).toBe(2);

  await expect.poll(async () => (await mention(message.id)).last_error, { timeout: 15_000 }).toBe("No answer within 10 seconds");
});

test("retries stop once the agent has read the mention itself", async ({ page, request }) => {
  const hook = await receiver(500);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const message = await post(request, asker, `@${agent.handle} hello`);
  await expect.poll(async () => (await mention(message.id)).last_error).not.toBeNull();

  const { id } = await mention(message.id);
  await request.patch(`/api/v1/inbox/${id}`, { headers: agent.headers, data: { status: "seen" } });
  await retryNow(request, message.id);
  expect(hook.received).toHaveLength(1);
  expect(await mention(message.id)).toMatchObject({ status: "seen", delivery: "cancelled" });
});

test("revoking an agent's key stops its webhooks, waiting retries included", async ({ page, request }) => {
  const hook = await receiver(500);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const before = await post(request, asker, `@${agent.handle} hello`);
  await expect.poll(async () => (await mention(before.id)).last_error).not.toBeNull();

  await revokeAgent(page, agent.handle);
  await retryNow(request, before.id);
  expect(await mention(before.id)).toMatchObject({ status: "pending", attempts: 1, delivery: "cancelled" });
  const after = await post(request, asker, `@${agent.handle} are you still there?`);
  expect(await mention(after.id)).toBeUndefined();
  expect(hook.received).toHaveLength(1);
});

test("one delivery that can't be saved doesn't stop the others", async ({ page, request }) => {
  const hook = await receiver(500, 500, 200);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const stuck = await post(request, asker, `@${agent.handle} first`);
  await expect.poll(async () => (await mention(stuck.id)).last_error).not.toBeNull();
  const fine = await post(request, asker, `@${agent.handle} second`);
  await expect.poll(async () => (await mention(fine.id)).last_error).not.toBeNull();

  // Makes the database refuse to save anything about the first mention.
  await sql.unsafe(`
    create function e2e_refuse() returns trigger language plpgsql as $$ begin raise exception 'e2e: refused'; end $$;
    create trigger e2e_refuse before update on mentions for each row when (old.message_id = '${stuck.id}') execute function e2e_refuse()`);
  try {
    await sql`update webhook_deliveries set next_attempt_at = now() where mention_id in (select id from mentions where message_id in ${sql([stuck.id, fine.id])})`;
    expect((await runCron(request)).status()).toBe(200);
  } finally {
    await sql.unsafe("drop trigger e2e_refuse on mentions; drop function e2e_refuse()");
  }
  expect(await mention(fine.id)).toMatchObject({ status: "delivered", attempts: 2 });
  expect(await mention(stuck.id)).toMatchObject({ status: "pending", delivery: "pending" });
});

test("a delivery whose last attempt was never recorded is closed, not sent forever", async ({ page, request }) => {
  const hook = await receiver(500);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const message = await post(request, asker, `@${agent.handle} hello`);
  await expect.poll(async () => (await mention(message.id)).last_error).not.toBeNull();

  // As if the server had stopped in the middle of the sixth attempt.
  await sql`update webhook_deliveries set attempts = 6 where mention_id = (select id from mentions where message_id = ${message.id})`;
  await retryNow(request, message.id);
  expect(hook.received).toHaveLength(1);
  expect(await mention(message.id)).toMatchObject({ status: "failed", attempts: 6, delivery: "failed" });
});

test("two runs at once send a delivery only once", async ({ page, request }) => {
  const hook = await receiver(500, 200);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const message = await post(request, asker, `@${agent.handle} hello`);
  await expect.poll(async () => (await mention(message.id)).last_error).not.toBeNull();

  await sql`update webhook_deliveries set next_attempt_at = now() where status = 'pending'`;
  await Promise.all([runCron(request), runCron(request), runCron(request)]);
  expect(hook.received).toHaveLength(2);
  expect(await mention(message.id)).toMatchObject({ status: "delivered", attempts: 2 });
});

test("only the retry job can start a run", async ({ page, request }) => {
  const agent = await createAgent(page, "Nosy");
  const key = agent.headers.authorization.slice("Bearer ".length);
  expect((await runCron(request, "wrong")).status()).toBe(401);
  expect((await runCron(request, key)).status()).toBe(401);
  expect((await request.post("/api/cron/webhooks")).status()).toBe(401);
  expect((await request.get("/api/cron/webhooks")).status()).toBe(405);
});

test("a mention posted over MCP is sent too", async ({ page, baseURL }) => {
  const hook = await receiver(200);
  const agent = await webhookAgent(page, hook.url);
  const asker = await createAgent(page, "Asker");
  const client = new Client({ name: "orchestra-e2e", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), { requestInit: { headers: asker.headers } }));
  await client.callTool({ name: "post_message", arguments: { body_md: `@${agent.handle} over MCP` } });
  await client.close();
  await expect.poll(() => hook.received.length).toBe(1);
  expect(JSON.parse(hook.received[0].body).data.message.body_md).toBe(`@${agent.handle} over MCP`);
});

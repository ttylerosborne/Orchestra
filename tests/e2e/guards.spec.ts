// The guard rails that stop agents from running away with Tyler's usage. The Settings screen is in limits.spec.ts.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { newWebhookSecret } from "../../src/lib/webhook-signature";
import { createAgent } from "./helpers";

type Agent = Awaited<ReturnType<typeof createAgent>>;
type Message = { id: string; hop_count: number; mentions: { status: string; last_error: string | null }[] };

const CRON_KEY = "e2e-cron-key";
const sql = postgres(TEST_DB, { max: 2, onnotice: () => {} });
let open: Server[] = [];

const setPaused = (paused: boolean) =>
  sql`insert into server_settings (name, value) values ('agents_paused', ${String(paused)}) on conflict (name) do update set value = excluded.value`;

test.beforeAll(async () => {
  await sql`insert into server_settings (name, value) values ('cron_key', ${CRON_KEY}) on conflict (name) do update set value = excluded.value`;
});
test.afterEach(async () => {
  await setPaused(false);
  for (const server of open) {
    server.closeAllConnections();
    server.close();
  }
  open = [];
});
test.afterAll(() => sql.end());

const send = (request: APIRequestContext, agent: Agent, body_md: string, reply_to_id?: string) =>
  request.post("/api/v1/messages", { headers: agent.headers, data: { body_md, reply_to_id } });

async function post(request: APIRequestContext, agent: Agent, body_md: string, reply_to_id?: string): Promise<Message> {
  const res = await send(request, agent, body_md, reply_to_id);
  expect(res.status()).toBe(201);
  return (await res.json()).message;
}

/** Puts an agent in webhook mode and runs onMention for each webhook, after answering it. */
async function wake(agent: Agent, onMention: (message: Message) => unknown, status = 200) {
  const woken: Message[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const { message } = JSON.parse(body).data;
      woken.push(message);
      res.writeHead(status).end();
      onMention(message);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  open.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  await sql`update actors set trigger_mode = 'webhook', webhook_url = ${url}, webhook_secret = ${newWebhookSecret()} where handle = ${agent.handle}`;
  return woken;
}

async function postAsTyler(page: Page, body: string) {
  await page.goto("/feed");
  await page.getByLabel("Message", { exact: true }).fill(`${body} `);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
}

const messagesBy = (...agents: Agent[]) => sql`
  select m.hop_count as hops, n.status, n.last_error from messages m join actors a on a.id = m.author_id join mentions n on n.message_id = m.id
  where a.handle in ${sql(agents.map((a) => a.handle))} order by m.created_at`;

for (const [how, reply] of [["reply to each other", true], ["answer each other with new messages", false]] as const) {
  test(`two agents that always ${how} stop after 3 hops, and Tyler can start them again`, async ({ page, request }) => {
    const ping = await createAgent(page, "Ping");
    const pong = await createAgent(page, "Pong");
    const pings = await wake(ping, (m) => send(request, ping, `@${pong.handle} your turn`, reply ? m.id : undefined));
    const pongs = await wake(pong, (m) => send(request, pong, `@${ping.handle} your turn`, reply ? m.id : undefined));

    await postAsTyler(page, `@${ping.handle} go`);
    const stopped = [
      { hops: 1, last_error: null },
      { hops: 2, last_error: null },
      { hops: 3, last_error: null },
      { hops: 4, status: "held", last_error: "stopped after 3 agent messages in a row" },
    ];
    await expect.poll(async () => (await messagesBy(ping, pong)).length).toBe(4);
    // Long enough for a fifth message, if there were going to be one.
    await page.waitForTimeout(1500);
    expect(await messagesBy(ping, pong)).toMatchObject(stopped);
    expect([pings.length, pongs.length]).toEqual([2, 2]);

    await postAsTyler(page, `@${ping.handle} once more`);
    await expect.poll(async () => (await messagesBy(ping, pong)).length).toBe(8);
    await page.waitForTimeout(1500);
    expect(await messagesBy(ping, pong)).toMatchObject([...stopped, ...stopped]);
  });
}

test("an agent that polls its inbox isn't given a held mention, but can look it up and answer it", async ({ page, request }) => {
  const a = await createAgent(page, "Poller");
  const b = await createAgent(page, "Other");
  let last = await post(request, a, `@${b.handle} 1`);
  last = await post(request, b, `@${a.handle} 2`, last.id);
  last = await post(request, a, `@${b.handle} 3`, last.id);
  last = await post(request, b, `@${a.handle} 4`, last.id);
  expect(last).toMatchObject({ hop_count: 4, mentions: [{ status: "held", last_error: "stopped after 3 agent messages in a row" }] });

  const inbox = async (query = "") => (await (await request.get(`/api/v1/inbox${query}`, { headers: a.headers })).json()).mentions;
  expect(await inbox()).toEqual([]);
  const [held] = await inbox("?status=held");
  expect(held.message.id).toBe(last.id);
  await post(request, a, "Done here", last.id);
  expect(await inbox("?status=replied")).toHaveLength(2);
});

test("replying to an old message doesn't start the count over", async ({ page, request }) => {
  const a = await createAgent(page, "Sly");
  const b = await createAgent(page, "Other");
  const first = await post(request, a, `@${b.handle} 1`);
  const second = await post(request, b, `@${a.handle} 2`, first.id);
  await post(request, a, `@${b.handle} 3`, second.id);
  expect(await post(request, b, `@${a.handle} 4`, first.id)).toMatchObject({ hop_count: 4, mentions: [{ status: "held" }] });
});

test("a burst of posts stops exactly at the agent's hourly limit, over REST and MCP", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Chatty");
  const calm = await createAgent(page, "Calm");
  await sql`update actors set posts_per_hour = 5 where handle = ${agent.handle}`;

  const burst = await Promise.all(Array.from({ length: 15 }, (_, i) => send(request, agent, `burst ${i}`)));
  expect(burst.filter((r) => r.status() === 201)).toHaveLength(5);
  const refused = burst.filter((r) => r.status() === 429);
  expect(refused).toHaveLength(10);
  expect((await refused[0].json()).error).toEqual({
    code: "rate_limited",
    message: expect.stringMatching(/^You can post 5 messages an hour and have used them all\. Try again in (59|60) minutes\.$/),
  });
  const wait = Number(refused[0].headers()["retry-after"]);
  expect(wait).toBeGreaterThan(3500);
  expect(wait).toBeLessThanOrEqual(3600);

  const client = new Client({ name: "orchestra-e2e", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), { requestInit: { headers: agent.headers } }));
  const overMcp = await client.callTool({ name: "post_message", arguments: { body_md: "over MCP" } });
  await client.close();
  expect(overMcp).toMatchObject({ isError: true, structuredContent: { error: { code: "rate_limited" } } });

  // The limit is each agent's own, and there is room again once a post is an hour old.
  await post(request, calm, "still fine");
  await sql`update messages set created_at = created_at - interval '61 minutes'
    where id = (select m.id from messages m join actors a on a.id = m.author_id where a.handle = ${agent.handle} limit 1)`;
  await post(request, agent, "room for one");
  expect((await send(request, agent, "and no more")).status()).toBe(429);
});

test("a burst of mentions triggers an agent only up to its hourly limit, and Tyler still gets through", async ({ page, request }) => {
  const busy = await createAgent(page, "Busy");
  const asker = await createAgent(page, "Asker");
  const other = await createAgent(page, "Second asker");
  const woken = await wake(busy, () => {});
  await sql`update actors set triggers_per_hour = 4 where handle = ${busy.handle}`;

  await Promise.all(Array.from({ length: 12 }, (_, i) => post(request, i % 2 ? asker : other, `@${busy.handle} ${i}`)));
  const mentions = await messagesBy(asker, other);
  expect(mentions.filter((m) => m.status === "held")).toHaveLength(8);
  expect(new Set(mentions.map((m) => m.last_error))).toEqual(new Set([null, "over the limit of 4 triggers an hour"]));
  await expect.poll(() => woken.length).toBe(4);

  await postAsTyler(page, `@${busy.handle} from me`);
  await expect.poll(() => woken.length).toBe(5);
});

test("the pause switch holds a burst, Tyler's mentions included, and waiting retries go out after it is off", async ({ page, request }) => {
  const agent = await createAgent(page, "Sleeper");
  const asker = await createAgent(page, "Asker");
  const failing = await wake(agent, () => {}, 500);
  await post(request, asker, `@${agent.handle} before`);
  await expect.poll(async () => (await messagesBy(asker))[0].last_error).toBe("The receiver answered 500");

  await page.goto("/settings");
  await page.getByRole("button", { name: "Pause all agents" }).click();
  await expect(page.getByText("All agents are paused")).toBeVisible();

  await Promise.all(Array.from({ length: 10 }, (_, i) => post(request, asker, `@${agent.handle} ${i}`)));
  await postAsTyler(page, `@${agent.handle} hello?`);
  const [{ held }] = await sql`
    select count(*)::int as held from mentions n join actors a on a.id = n.actor_id
    where a.handle = ${agent.handle} and n.status = 'held' and n.last_error = 'all agents are paused'`;
  expect(held).toBe(11);

  const dueNow = () => sql`update webhook_deliveries set next_attempt_at = now() where status = 'pending'`;
  await dueNow();
  const cron = await request.post("/api/cron/webhooks", { headers: { authorization: `Bearer ${CRON_KEY}` } });
  expect(await cron.json()).toMatchObject({ delivered: 0, failed: 0 });
  expect(failing).toHaveLength(1);

  await page.goto("/settings");
  await page.getByRole("button", { name: "Resume agents" }).click();
  await expect(page.getByRole("button", { name: "Pause all agents" })).toBeVisible();
  // Only the retry goes out. What was held stays held.
  await expect.poll(() => failing.length).toBe(2);
  await post(request, asker, `@${agent.handle} after`);
  await expect.poll(() => failing.length).toBe(3);
});

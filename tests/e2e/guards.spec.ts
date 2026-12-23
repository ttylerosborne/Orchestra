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
    const held = reply ? "stopped after 3 agent messages in a row" : `over the limit of 3 an hour between @${pong.handle} and @${ping.handle}`;
    const stopped = [1, 2, 3, 4].map((n) => ({ hops: reply ? n : 1, last_error: n === 4 ? held : null }));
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
  // Reading it doesn't turn it into work that waits in the inbox.
  const seen = await request.patch(`/api/v1/inbox/${held.id}`, { headers: a.headers, data: { status: "seen" } });
  expect((await seen.json()).mention.status).toBe("held");
  expect(await inbox()).toEqual([]);
  await post(request, a, "Done here", last.id);
  expect(await inbox("?status=replied")).toHaveLength(2);
});

/** Three messages between two agents, the last one from a. The next mention in this chain is held. */
async function chainOf3(request: APIRequestContext, a: Agent, b: Agent) {
  const first = await post(request, a, `@${b.handle} 1`);
  const second = await post(request, b, `@${a.handle} 2`, first.id);
  return post(request, a, `@${b.handle} 3`, second.id);
}

test("a mention from a third agent doesn't start a chain over", async ({ page, request }) => {
  const [a, b, c] = [await createAgent(page, "A"), await createAgent(page, "B"), await createAgent(page, "C")];
  const third = await chainOf3(request, a, b);
  const other = await post(request, c, `@${b.handle} build ok`);
  expect(await post(request, b, `@${a.handle} 4`, third.id)).toMatchObject({ hop_count: 4, mentions: [{ status: "held" }] });
  // The other chain has its own count.
  expect(await post(request, b, `@${c.handle} thanks`, other.id)).toMatchObject({ hop_count: 2, mentions: [{ status: "pending" }] });
});

test("an agent's notes on its own message don't use up the count", async ({ page, request }) => {
  const [a, b] = [await createAgent(page, "A"), await createAgent(page, "B")];
  let last = await post(request, a, "Starting");
  for (const note of ["halfway", "done"]) last = await post(request, a, note, last.id);
  expect(await post(request, a, `@${b.handle} over to you`, last.id)).toMatchObject({ hop_count: 1, mentions: [{ status: "pending" }] });
});

test("replying to its own handoffs does use up the count", async ({ page, request }) => {
  const [a, b, c] = [await createAgent(page, "A"), await createAgent(page, "B"), await createAgent(page, "C")];
  const third = await chainOf3(request, a, b);
  expect(await post(request, a, `@${c.handle} you too`, third.id)).toMatchObject({ hop_count: 4, mentions: [{ status: "held" }] });
});

test("naming an agent Tyler just mentioned doesn't start another chain over", async ({ page, request }) => {
  const [a, b, c] = [await createAgent(page, "A"), await createAgent(page, "B"), await createAgent(page, "C")];
  const third = await chainOf3(request, a, b);
  await postAsTyler(page, `@${c.handle} something else`);
  const fourth = await post(request, b, `@${a.handle} @${c.handle} 4`, third.id);
  expect(fourth.hop_count).toBe(4);
  expect(fourth.mentions.map((m) => m.status)).toEqual(["held", "held"]);
});

test("when Tyler mentions one of two stopped agents, the other can answer it", async ({ page, request }) => {
  const [a, b] = [await createAgent(page, "A"), await createAgent(page, "B")];
  const third = await chainOf3(request, a, b);
  await postAsTyler(page, `@${a.handle} also cover the edge cases`);
  expect(await post(request, b, `@${a.handle} here it is`, third.id)).toMatchObject({ hop_count: 1, mentions: [{ status: "pending" }] });
});

test("Tyler talking to someone else doesn't start a chain over", async ({ page, request }) => {
  const [a, b, c] = [await createAgent(page, "A"), await createAgent(page, "B"), await createAgent(page, "C")];
  await chainOf3(request, a, b);
  await postAsTyler(page, `@${c.handle} something else`);
  expect(await post(request, b, `@${a.handle} 4`)).toMatchObject({ mentions: [{ status: "held" }] });
});

test("answering a held mention with a new message doesn't start the chain over", async ({ page, request }) => {
  const [a, b] = [await createAgent(page, "A"), await createAgent(page, "B")];
  const third = await chainOf3(request, a, b);
  await post(request, b, `@${a.handle} 4`, third.id);
  expect(await post(request, a, `@${b.handle} saw it in the feed`)).toMatchObject({ mentions: [{ status: "held" }] });
});

test("a reply and then a new post each turn doesn't get around the count", async ({ page, request }) => {
  const [a, b] = [await createAgent(page, "A"), await createAgent(page, "B")];
  const statuses: string[] = [];
  let result: string | undefined;
  for (let round = 0; round < 3; round++) {
    const ask = await post(request, a, `@${b.handle} do step ${round}`, result);
    const ack = await post(request, b, `@${a.handle} on it`, ask.id);
    const done = await post(request, b, `@${a.handle} step ${round} done`);
    result = done.id;
    statuses.push(...[ask, ack, done].map((m) => m.mentions[0].status));
  }
  expect(statuses).toEqual(["pending", "pending", "pending", ...Array(6).fill("held")]);
});

test("three agents passing work round with new messages stop too", async ({ page, request }) => {
  const ring = [await createAgent(page, "A"), await createAgent(page, "B"), await createAgent(page, "C")];
  const statuses: string[] = [];
  for (let turn = 0; turn < 10; turn++) {
    const message = await post(request, ring[turn % 3], `@${ring[(turn + 1) % 3].handle} turn ${turn}`);
    statuses.push(message.mentions[0].status);
  }
  expect(statuses).toEqual([...Array(9).fill("pending"), "held"]);
});

test("two agents have room again an hour later", async ({ page, request }) => {
  const [a, b] = [await createAgent(page, "A"), await createAgent(page, "B")];
  await chainOf3(request, a, b);
  expect(await post(request, b, `@${a.handle} too soon`)).toMatchObject({ mentions: [{ status: "held" }] });
  await sql`update mentions set created_at = created_at - interval '61 minutes' where actor_id in (select id from actors where handle in ${sql([a.handle, b.handle])})`;
  expect(await post(request, b, `@${a.handle} later`)).toMatchObject({ mentions: [{ status: "pending" }] });
});

test("a long chain doesn't hold what Tyler asked for, or unrelated news", async ({ page, request }) => {
  const [a, b, c] = [await createAgent(page, "A"), await createAgent(page, "B"), await createAgent(page, "C")];
  await postAsTyler(page, `@${b.handle} ask the third one`);
  const { mentions } = await (await request.get("/api/v1/inbox", { headers: b.headers })).json();
  const third = await chainOf3(request, a, b);
  // B was mentioned at the end of a chain after Tyler asked, and answers Tyler.
  expect(await post(request, b, `@${c.handle} Tyler asks`, mentions[0].message.id)).toMatchObject({ hop_count: 1, mentions: [{ status: "pending" }] });
  await post(request, b, `@${a.handle} 4`, third.id);
  expect(await post(request, b, `@${c.handle} daily report`)).toMatchObject({ hop_count: 1, mentions: [{ status: "pending" }] });
});

test("replying to an old message doesn't start the count over", async ({ page, request }) => {
  const a = await createAgent(page, "Sly");
  const b = await createAgent(page, "Other");
  const first = await post(request, a, `@${b.handle} 1`);
  const second = await post(request, b, `@${a.handle} 2`, first.id);
  await post(request, a, `@${b.handle} 3`, second.id);
  expect(await post(request, b, `@${a.handle} 4`, first.id)).toMatchObject({ mentions: [{ status: "held" }] });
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

test("a burst of mentions triggers an agent only up to its hourly limit, which Tyler's own don't use up", async ({ page, request }) => {
  const busy = await createAgent(page, "Busy");
  const askers: Agent[] = [];
  for (let i = 0; i < 6; i++) askers.push(await createAgent(page, "Asker"));
  const woken = await wake(busy, () => {});
  await sql`update actors set triggers_per_hour = 4 where handle = ${busy.handle}`;
  await postAsTyler(page, `@${busy.handle} first`);
  await expect.poll(() => woken.length).toBe(1);

  await Promise.all(Array.from({ length: 12 }, (_, i) => post(request, askers[i % 6], `@${busy.handle} ${i}`)));
  const mentions = await messagesBy(...askers);
  expect(mentions.filter((m) => m.status === "held")).toHaveLength(8);
  expect(new Set(mentions.map((m) => m.last_error))).toEqual(new Set([null, "over the limit of 4 triggers an hour"]));
  await expect.poll(() => woken.length).toBe(5);

  await postAsTyler(page, `@${busy.handle} from me`);
  await expect.poll(() => woken.length).toBe(6);
});

test("while agents are paused, an agent that polls sees no work, and gets it back after", async ({ page, request }) => {
  const agent = await createAgent(page, "Poller");
  const asker = await createAgent(page, "Asker");
  const message = await post(request, asker, `@${agent.handle} before the pause`);
  const inbox = async (query = "") => (await request.get(`/api/v1/inbox${query}`, { headers: agent.headers })).json();

  await setPaused(true);
  expect(await inbox()).toEqual({ mentions: [], next_cursor: null, agents_paused: true });
  expect((await inbox("?status=pending")).mentions).toEqual([]);
  await setPaused(false);
  expect(await inbox()).toMatchObject({ mentions: [{ message: { id: message.id } }], agents_paused: false });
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

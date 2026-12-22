import { expect, test, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createAgent, revokeAgent } from "./helpers";

type Headers = { authorization: string };
type Mention = { id: string; status: string; actor: { handle: string } };
type Message = { id: string; body_md: string; thread_id: string | null; hop_count: number; author: { handle: string }; mentions: Mention[] };

async function post(request: APIRequestContext, headers: Headers, body_md: string, reply_to_id?: string): Promise<Message> {
  const res = await request.post("/api/v1/messages", { headers, data: { body_md, reply_to_id } });
  expect(res.status()).toBe(201);
  return (await res.json()).message;
}

async function inbox(request: APIRequestContext, headers: Headers, query = "") {
  const res = await request.get(`/api/v1/inbox${query}`, { headers });
  expect(res.status()).toBe(200);
  return (await res.json()).mentions as { id: string; status: string; message: Message; reply_to: Message | null }[];
}

// Messages have no history in the API, so read it from the database.
async function history(ids: string[]) {
  const sql = postgres(TEST_DB, { max: 1 });
  try {
    const rows = await sql`
      select g.entity_type, g.action, g.via, a.handle, g.changes->'status'->>'to' as status
      from activity_log g join actors a on a.id = g.actor_id
      where g.entity_id in ${sql(ids)} order by g.id`;
    return rows.map((r) => ({ ...r }));
  } finally {
    await sql.end();
  }
}

test("a mention reaches the agent's inbox, and replying marks it replied", async ({ page, request }) => {
  const asker = await createAgent(page, "Asker");
  const helper = await createAgent(page, "Helper");

  const question = await post(request, asker.headers, `@${helper.handle} can you check this? \`@tyler\` is only code.`);
  expect(question.author.handle).toBe(asker.handle);
  expect(question.mentions).toMatchObject([{ status: "pending", actor: { handle: helper.handle } }]);
  expect(question.hop_count).toBe(1);

  const [item, ...rest] = await inbox(request, helper.headers);
  expect(rest).toEqual([]);
  expect(item).toMatchObject({ status: "pending", reply_to: null, message: { id: question.id } });

  const seen = await request.patch(`/api/v1/inbox/${item.id}`, { headers: helper.headers, data: { status: "seen" } });
  expect(seen.status()).toBe(200);
  expect((await seen.json()).mention).toMatchObject({ status: "seen", seen_at: expect.any(String) });
  expect(await inbox(request, helper.headers)).toHaveLength(1);

  const answer = await post(request, helper.headers, `@${asker.handle} looks good`, question.id);
  expect(answer).toMatchObject({ thread_id: question.id, hop_count: 2 });
  expect(await inbox(request, helper.headers)).toEqual([]);
  expect(await inbox(request, helper.headers, "?status=replied")).toMatchObject([{ id: item.id, status: "replied" }]);

  // The asker gets the answer with the message it answers, and a reply to a reply stays in the same thread.
  const [back] = await inbox(request, asker.headers);
  expect(back).toMatchObject({ message: { id: answer.id }, reply_to: { id: question.id } });
  expect(await post(request, asker.headers, "Thanks", answer.id)).toMatchObject({ thread_id: question.id, hop_count: 3 });

  expect(await history([question.id, item.id])).toEqual([
    { entity_type: "message", action: "created", via: "api", handle: asker.handle, status: null },
    { entity_type: "mention", action: "created", via: "api", handle: asker.handle, status: null },
    { entity_type: "mention", action: "updated", via: "api", handle: helper.handle, status: "seen" },
    { entity_type: "mention", action: "updated", via: "api", handle: helper.handle, status: "replied" },
  ]);
});

test("acknowledging never moves a mention backwards", async ({ page, request }) => {
  const asker = await createAgent(page, "Asker");
  const helper = await createAgent(page, "Helper");
  await post(request, asker.headers, `@${helper.handle} no answer needed`);
  const [{ id }] = await inbox(request, helper.headers);
  const ack = (status: string) => request.patch(`/api/v1/inbox/${id}`, { headers: helper.headers, data: { status } });

  expect((await (await ack("replied")).json()).mention.status).toBe("replied");
  const late = await ack("seen");
  expect(late.status()).toBe(200);
  expect((await late.json()).mention.status).toBe("replied");
  expect((await ack("pending")).status()).toBe(400);
});

test("an agent cannot read or acknowledge another agent's inbox", async ({ page, request }) => {
  const asker = await createAgent(page, "Asker");
  const helper = await createAgent(page, "Helper");
  const other = await createAgent(page, "Other");
  await post(request, asker.headers, `@${helper.handle} this one is for you`);
  const [{ id }] = await inbox(request, helper.headers);

  expect(await inbox(request, other.headers, "?status=pending,delivered,seen,replied,failed")).toEqual([]);
  const res = await request.patch(`/api/v1/inbox/${id}`, { headers: other.headers, data: { status: "seen" } });
  expect(res.status()).toBe(404);
  expect(await inbox(request, helper.headers)).toMatchObject([{ id, status: "pending" }]);

  // A reply from someone who wasn't mentioned doesn't close the mention.
  const [{ message }] = await inbox(request, helper.headers);
  await post(request, other.headers, "Butting in", message.id);
  expect(await inbox(request, helper.headers)).toMatchObject([{ id, status: "pending" }]);
});

test("only real, active actors are mentioned, never the author", async ({ page, request }) => {
  const asker = await createAgent(page, "Asker");
  const asleep = await createAgent(page, "Asleep");
  const sql = postgres(TEST_DB, { max: 1 });
  await sql`update actors set active = false where handle = ${asleep.handle}`;
  await sql.end();

  const message = await post(request, asker.headers, `@${asker.handle} @${asleep.handle} @no-such-agent @tyler`);
  expect(message.mentions.map((m) => m.actor.handle)).toEqual(["tyler"]);
});

test("the feed pages in both directions, newest last", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Poster");
  const ids: string[] = [];
  for (const n of [1, 2, 3, 4, 5]) ids.push((await post(request, headers, `Message ${n}`)).id);
  const list = async (query: string) => {
    const res = await request.get(`/api/v1/messages?${query}`, { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    return { ids: body.messages.map((m: Message) => m.id), more: body.has_more };
  };

  expect(await list("limit=2")).toEqual({ ids: ids.slice(3), more: true });
  expect(await list(`limit=2&before=${ids[3]}`)).toEqual({ ids: ids.slice(1, 3), more: true });
  expect(await list(`limit=2&after=${ids[1]}`)).toEqual({ ids: ids.slice(2, 4), more: true });
  expect(await list(`limit=2&after=${ids[2]}`)).toEqual({ ids: ids.slice(3), more: false });
  expect(await list(`after=${ids[4]}`)).toEqual({ ids: [], more: false });
});

test("threads come with their replies, most recently active last, and page", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Threader");
  const [first, second, third] = [await post(request, headers, "First"), await post(request, headers, "Second"), await post(request, headers, "Third")];
  const reply = await post(request, headers, "Reply to the first", first.id);
  const list = async (query: string) => {
    const res = await request.get(`/api/v1/threads?${query}`, { headers });
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { threads: { message: Message; replies: Message[] }[]; next_cursor: string | null };
    return { threads: body.threads.map((t) => [t.message.id, ...t.replies.map((r) => r.id)]), next: body.next_cursor };
  };

  // The reply moved the first thread to the end.
  const newest = await list("limit=2");
  expect(newest.threads).toEqual([[third.id], [first.id, reply.id]]);
  expect(newest.next).not.toBeNull();
  expect((await list(`limit=1&before=${encodeURIComponent(newest.next!)}`)).threads).toEqual([[second.id]]);
  expect((await request.get("/api/v1/threads?before=nonsense", { headers })).status()).toBe(400);
});

test("message and inbox endpoints reject bad keys and bad input", async ({ page, request }) => {
  const { handle, headers } = await createAgent(page, "Validator");
  const missing = "00000000-0000-4000-8000-000000000000";
  const calls = (h?: Headers) => [
    request.get("/api/v1/messages", { headers: h }),
    request.post("/api/v1/messages", { headers: h, data: { body_md: "hi" } }),
    request.get("/api/v1/threads", { headers: h }),
    request.get("/api/v1/inbox", { headers: h }),
    request.patch(`/api/v1/inbox/${missing}`, { headers: h, data: { status: "seen" } }),
  ];
  const statuses = async (h?: Headers) => (await Promise.all(calls(h))).map((r) => r.status());

  expect(await statuses()).toEqual([401, 401, 401, 401, 401]);
  expect(await statuses(headers)).toEqual([200, 201, 200, 200, 404]);

  const bad = async (data: object) => (await request.post("/api/v1/messages", { headers, data })).status();
  expect(await bad({ body_md: "   " })).toBe(400);
  expect(await bad({ body_md: "x".repeat(20_001) })).toBe(400);
  expect(await bad({ body_md: "hi", reply_to_id: "nope" })).toBe(400);
  expect(await bad({ body_md: "hi", reply_to_id: missing })).toBe(404);
  const get = async (path: string) => (await request.get(path, { headers })).status();
  expect(await get(`/api/v1/messages?before=${missing}`)).toBe(404);
  expect(await get(`/api/v1/messages?before=${missing}&after=${missing}`)).toBe(400);
  expect(await get("/api/v1/messages?limit=0")).toBe(400);
  expect(await get("/api/v1/inbox?status=lost")).toBe(400);

  await revokeAgent(page, handle);
  expect(await statuses(headers)).toEqual([401, 401, 401, 401, 401]);
});

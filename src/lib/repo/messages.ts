// The feed and each actor's inbox of mentions.
import type postgres from "postgres";
import { db, tx, type Via } from "../db";
import { parseMentions } from "../mentions";
import { MENTION_STATUSES, type InboxQuery, type MentionAck, type MessageCreate, type MessageQuery, type ThreadQuery } from "../schemas";
import { NotFoundError } from "./errors";
import { agentsPaused, checkPostLimit, hopsFor, lockAgents, reasonToHold } from "./guards";
import { notifyOfMessage } from "./notifications";
import { fetchPage, type Page, type Sort } from "./page";
import type { Actor, InboxItem, Message, Thread } from "./types";
import { queueWebhooks } from "./webhooks";

const MESSAGE_SELECT = `
  m.id, m.body_md, m.reply_to_id, m.thread_id, m.hop_count, m.created_at,
  json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as author,
  coalesce((
    select json_agg(json_build_object(
      'id', n.id, 'status', n.status, 'last_error', n.last_error,
      'actor', json_build_object('id', b.id, 'handle', b.handle, 'display_name', b.display_name, 'kind', b.kind)
    ) order by b.handle)
    from mentions n join actors b on b.id = n.actor_id
    where n.message_id = m.id
  ), '[]'::json) as mentions,
  (select r.id from requests r where r.answer_message_id = m.id) as request_id`;

/** Internal, not re-exported. */
export async function messagesById(ids: string[]): Promise<Map<string, Message>> {
  if (!ids.length) return new Map();
  const sql = db();
  const rows = await sql<Message[]>`
    select ${sql.unsafe(MESSAGE_SELECT)}
    from messages m join actors a on a.id = m.author_id
    where m.id in ${sql(ids)}`;
  return new Map(rows.map((m) => [m.id, m]));
}

/** One page of the feed, oldest first. Without a cursor, the newest page. */
export async function listMessages(q: MessageQuery): Promise<{ messages: Message[]; has_more: boolean }> {
  const sql = db();
  const cursor = q.before ?? q.after;
  if (cursor) {
    const [found] = await sql`select 1 from messages where id = ${cursor}`;
    if (!found) throw new NotFoundError("message not found");
  }
  // Compare inside the database: JavaScript dates drop the microseconds.
  const at = sql`(select c.created_at, c.id from messages c where c.id = ${cursor ?? null})`;
  const rows = await sql<Message[]>`
    select ${sql.unsafe(MESSAGE_SELECT)}
    from messages m join actors a on a.id = m.author_id
    where m.channel is null
      ${q.before ? sql`and (m.created_at, m.id) < ${at}` : sql``}
      ${q.after ? sql`and (m.created_at, m.id) > ${at}` : sql``}
    order by ${q.after ? sql`m.created_at, m.id` : sql`m.created_at desc, m.id desc`}
    limit ${q.limit + 1}`;
  const messages = rows.slice(0, q.limit);
  return { messages: q.after ? messages : messages.reverse(), has_more: rows.length > q.limit };
}

/** Threads with all their replies, the most recently active last. Without a cursor, the most recent ones. */
export async function listThreads(q: ThreadQuery): Promise<{ threads: Thread[]; next_cursor: string | null }> {
  const sql = db();
  const [at, id] = q.before?.split("_") ?? [];
  // Text with a fixed width and every microsecond, so it sorts correctly and survives the trip to the client.
  const rows = await sql<{ id: string; last_activity_at: string }[]>`
    select id, to_char(last_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as last_activity_at
    from (
      select coalesce(thread_id, id) as id, max(created_at) as last_at
      from messages where channel is null group by 1
    ) t
    ${q.before ? sql`where (last_at, id) < (${at}::timestamptz, ${id}::uuid)` : sql``}
    order by last_at desc, id desc
    limit ${q.limit + 1}`;
  const page = rows.slice(0, q.limit).reverse();
  if (!page.length) return { threads: [], next_cursor: null };
  const messages = await sql<Message[]>`
    select ${sql.unsafe(MESSAGE_SELECT)}
    from messages m join actors a on a.id = m.author_id
    where m.id in ${sql(page.map((t) => t.id))} or m.thread_id in ${sql(page.map((t) => t.id))}
    order by m.created_at, m.id`;
  const threads = page.map((t) => ({
    message: messages.find((m) => m.id === t.id)!,
    replies: messages.filter((m) => m.thread_id === t.id),
    last_activity_at: t.last_activity_at,
  }));
  return { threads, next_cursor: rows.length > q.limit ? `${page[0].last_activity_at}_${page[0].id}` : null };
}

/** Posts to the feed, creates a mention for every active actor named, and closes the mention it answers. */
export async function postMessage(actor: Actor, input: MessageCreate, via: Via): Promise<Message> {
  const id = await tx(via, (sql) => insertMessage(sql, actor, input));
  return (await messagesById([id])).get(id)!;
}

/**
 * The same inside a transaction. mentions_in is the part of the text whose handles count, when that isn't all of it.
 * never_hold is an agent whose mention waits while it is paused, instead of being held for good. Internal, not re-exported.
 */
export async function insertMessage(
  sql: postgres.TransactionSql,
  actor: Actor,
  input: MessageCreate & { mentions_in?: string; never_hold?: string },
): Promise<string> {
  let parent: { id: string; thread_id: string | null; by_owner: boolean } | undefined;
  if (input.reply_to_id) {
    [parent] = await sql<NonNullable<typeof parent>[]>`
      select m.id, m.thread_id, a.kind = 'human' as by_owner from messages m join actors a on a.id = m.author_id where m.id = ${input.reply_to_id}`;
    if (!parent) throw new NotFoundError("the message you are replying to was not found");
  }
  // An actor naming itself is not a mention.
  const others = await sql<{ id: string; handle: string; kind: Actor["kind"] }[]>`select id, handle, kind from actors where active and id <> ${actor.id}`;
  const handles = parseMentions(input.mentions_in ?? input.body_md, others.map((o) => o.handle));
  const named = others.filter((o) => handles.includes(o.handle));

  const agents = await lockAgents(sql, [actor.id, ...named.map((n) => n.id)]);
  const author = agents.get(actor.id);
  if (author) await checkPostLimit(sql, author);
  const hops = await hopsFor(sql, actor, parent?.id ?? null);
  const [row] = await sql<{ id: string }[]>`
    insert into messages (author_id, body_md, reply_to_id, thread_id, hop_count)
    values (${actor.id}, ${input.body_md}, ${parent?.id ?? null}, ${parent ? (parent.thread_id ?? parent.id) : null}, ${hops})
    returning id`;

  for (const { id: actorId } of named) {
    const agent = agents.get(actorId);
    const held = !agent || actorId === input.never_hold ? null : author?.paused ? `@${author.handle} is paused` : await reasonToHold(sql, agent, actor, hops);
    await sql`
      insert into mentions (message_id, actor_id, created_by, updated_by, status, last_error, held_at)
      values (${row.id}, ${actorId}, ${actor.id}, ${actor.id}, ${held ? "held" : "pending"}, ${held}, ${held ? sql`now()` : null})`;
  }
  if (named.length) await queueWebhooks(sql, row.id);
  if (actor.kind === "agent") await notifyOfMessage(sql, row.id, { reply: !!parent?.by_owner, mention: named.some((n) => n.kind === "human") });
  if (parent) {
    await sql`
      update mentions set status = 'replied', replied_at = now(), updated_by = ${actor.id}
      where message_id = ${parent.id} and actor_id = ${actor.id} and status <> 'replied'`;
  }
  return row.id;
}

type MentionRow = Omit<InboxItem, "message" | "reply_to"> & { message_id: string };
const MENTION_COLS = "id, message_id, status, attempts, last_error, created_at, delivered_at, seen_at, replied_at";

async function withMessages(rows: MentionRow[]): Promise<InboxItem[]> {
  const messages = await messagesById(rows.map((r) => r.message_id));
  const parents = await messagesById([...messages.values()].flatMap((m) => m.reply_to_id ?? []));
  return rows.map(({ message_id, ...mention }) => {
    const message = messages.get(message_id)!;
    return { ...mention, message, reply_to: message.reply_to_id ? parents.get(message.reply_to_id)! : null };
  });
}

const OLDEST_FIRST: Sort = { name: "oldest", dir: "asc", columns: [["created_at", "timestamptz"], ["id", "uuid"]] };

/**
 * Mentions of this actor, oldest first. By default, the ones it has not replied to, without held ones: an agent that polls must not be triggered by those.
 * While this agent or all of them are paused, only the finished and held ones can be listed.
 */
export async function listInbox(actor: Actor, q: InboxQuery): Promise<Page<InboxItem> & { agents_paused: boolean }> {
  const sql = db();
  // Settings shows when an agent last looked. To the minute is enough, and saves a write when one polls often.
  await sql`
    update actors set last_inbox_at = now()
    where id = ${actor.id} and (last_inbox_at is null or last_inbox_at < now() - interval '1 minute')`;
  const [{ paused }] = await sql<{ paused: boolean }[]>`select paused from actors where id = ${actor.id}`;
  // The pause is for agents. Tyler reads his own inbox on his phone all the same.
  const agents_paused = actor.kind === "agent" && (paused || (await agentsPaused()));
  const wanted = q.status ?? MENTION_STATUSES.filter((s) => s !== "replied" && s !== "held");
  const statuses = agents_paused ? wanted.filter((s) => s === "replied" || s === "held") : wanted;
  if (!statuses.length) return { rows: [], next_cursor: null, agents_paused };
  const { rows, next_cursor } = await fetchPage<MentionRow>(OLDEST_FIRST, q, ({ key, after, tail }) => sql`
    select ${sql.unsafe(MENTION_COLS)}, ${key} from mentions
    where actor_id = ${actor.id} and status in ${sql(statuses)} ${after}
    ${tail}`);
  return { rows: await withMessages(rows), next_cursor, agents_paused };
}

/**
 * Marks one of this actor's own mentions seen or replied. `changed` is true for only one of several calls at once,
 * so two runs started for the same mention can tell which of them has it. Never moves a mention backwards, and a held one can only be closed.
 */
export async function acknowledgeMention(actor: Actor, id: string, status: MentionAck, via: Via): Promise<{ mention: InboxItem; changed: boolean }> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new NotFoundError("mention not found");
  const { row, changed } = await tx(via, async (sql) => {
    const updated = await sql`
      update mentions set status = ${status}, ${status === "seen" ? sql`seen_at` : sql`replied_at`} = now(), updated_by = ${actor.id}
      where id = ${id} and actor_id = ${actor.id}
        and status in ${sql(status === "seen" ? ["pending", "delivered", "failed"] : ["pending", "delivered", "failed", "held", "seen"])}`;
    const [found] = await sql<MentionRow[]>`
      select ${sql.unsafe(MENTION_COLS)} from mentions where id = ${id} and actor_id = ${actor.id}`;
    return { row: found, changed: updated.count > 0 };
  });
  if (!row) throw new NotFoundError("mention not found");
  return { mention: (await withMessages([row]))[0], changed };
}

// What agents said to Tyler that he hasn't read: replies to his messages, and mentions of him.
import { db, tx } from "../db";
import { messagesById } from "./messages";
import type { Message, UnreadSummary } from "./types";

type Tx = Parameters<Parameters<typeof tx>[1]>[0];
const MAX_SHOWN = 200;

/** Internal to the repo folder. Call it in the transaction that posts a message, after its mentions are saved. */
export async function noteReplyToOwner(sql: Tx, messageId: string) {
  await sql`
    insert into owner_replies (message_id)
    select m.id from messages m join actors o on o.kind = 'human' and o.id <> m.author_id
    where m.id = ${messageId} and (
      exists (select 1 from messages p where p.id = m.reply_to_id and p.author_id = o.id)
      or exists (select 1 from mentions n where n.message_id = m.id and n.actor_id = o.id)
    )`;
}

/** Oldest first, up to 200. */
export async function unreadReplies(): Promise<Message[]> {
  const sql = db();
  const rows = await sql<{ id: string }[]>`
    select message_id as id from owner_replies where read_at is null order by created_at, message_id limit ${MAX_SHOWN}`;
  const messages = await messagesById(rows.map((r) => r.id));
  return rows.map((r) => messages.get(r.id)!);
}

export async function unreadSummary(): Promise<UnreadSummary> {
  const [row] = await db()<UnreadSummary[]>`
    select count(*)::int as count, (array_agg(message_id order by created_at desc, message_id desc))[1] as newest
    from owner_replies where read_at is null`;
  return row;
}

/** Which of these messages he hasn't read. */
export async function unreadAmong(messageIds: string[]): Promise<Set<string>> {
  const rows = await db()<{ id: string }[]>`
    select message_id as id from owner_replies where read_at is null and message_id = any(${messageIds}::uuid[])`;
  return new Set(rows.map((r) => r.id));
}

export async function markRepliesRead(messageIds: string[]) {
  await tx("web", (sql) => sql`
    update owner_replies set read_at = now() where read_at is null and message_id = any(${messageIds}::uuid[])`);
}

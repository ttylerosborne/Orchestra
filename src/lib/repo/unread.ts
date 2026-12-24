// What agents said to Tyler that he hasn't read: replies to his messages, and mentions of him.
import type postgres from "postgres";
import { db, tx } from "../db";
import { messagesById } from "./messages";
import type { Message } from "./types";

const MAX_SHOWN = 200;

// He has read everything up to actors.feed_read_at.
const unread = (sql: postgres.Sql) => sql`
  from messages m
  join actors o on o.kind = 'human' and m.created_at > o.feed_read_at and m.author_id <> o.id
  where m.channel is null and (
    exists (select 1 from messages p where p.id = m.reply_to_id and p.author_id = o.id)
    or exists (select 1 from mentions n where n.message_id = m.id and n.actor_id = o.id)
  )`;

/** Oldest first, up to 200. */
export async function unreadReplies(): Promise<Message[]> {
  const sql = db();
  const rows = await sql<{ id: string }[]>`select m.id ${unread(sql)} order by m.created_at, m.id limit ${MAX_SHOWN}`;
  const messages = await messagesById(rows.map((r) => r.id));
  return rows.map((r) => messages.get(r.id)!);
}

export async function countUnreadReplies(): Promise<number> {
  const sql = db();
  const [row] = await sql<{ count: number }[]>`select count(*)::int as count ${unread(sql)}`;
  return row.count;
}

/** Marks this message and everything before it as read. It never goes back. */
export async function markFeedRead(messageId: string) {
  await tx("web", (sql) => sql`
    update actors set feed_read_at = m.created_at from messages m
    where actors.kind = 'human' and m.id = ${messageId} and m.created_at > actors.feed_read_at`);
}

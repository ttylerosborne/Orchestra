// What agents said to Tyler that he hasn't read: replies to his messages, and mentions of him.
// Database triggers add the rows, see 013_owner_replies.sql.
import { db, tx } from "../db";
import { messagesById } from "./messages";
import type { Message, UnreadSummary } from "./types";

const MAX_SHOWN = 200;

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
    select * from
      (select count(*)::int as count, (array_agg(message_id order by created_at desc, message_id desc))[1] as newest
        from owner_replies where read_at is null) replies,
      (select count(*)::int as open_requests, (array_agg(id order by created_at desc, id desc))[1] as newest_request
        from requests where status = 'open') questions`;
  return row;
}

export async function unreadReplyIds(): Promise<string[]> {
  const rows = await db()<{ id: string }[]>`select message_id as id from owner_replies where read_at is null`;
  return rows.map((r) => r.id);
}

export async function markRepliesRead(messageIds: string[]) {
  await tx("web", (sql) => sql`
    update owner_replies set read_at = now() where read_at is null and message_id = any(${messageIds}::uuid[])`);
}

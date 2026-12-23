import { json, withAgent } from "@/lib/api";
import { listInbox } from "@/lib/repo";
import { inboxQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req, actor) => {
  const q = inboxQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const { rows, next_cursor, agents_paused } = await listInbox(actor, q);
  return json({ mentions: rows, next_cursor, agents_paused });
});

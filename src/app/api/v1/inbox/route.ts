import { json, withAgent } from "@/lib/api";
import { listInbox } from "@/lib/repo";
import { inboxQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req, actor) => {
  const q = inboxQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json({ mentions: await listInbox(actor, q) });
});

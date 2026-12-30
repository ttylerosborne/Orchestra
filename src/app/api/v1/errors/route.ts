import { json, withAgent } from "@/lib/api";
import { listErrors } from "@/lib/repo";
import { errorQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req, actor) => {
  const { from, ...page } = errorQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const { rows, next_cursor } = await listErrors({ actorId: from === "me" ? actor.id : undefined, ...page });
  return json({ errors: rows, next_cursor });
});

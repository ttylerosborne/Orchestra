import { json, readJson, withAgent } from "@/lib/api";
import { createRequest, listRequests } from "@/lib/repo";
import { requestCreateSchema, requestQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req, actor) => {
  const { status, from, limit, cursor } = requestQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const { rows, next_cursor } = await listRequests({ askedBy: from === "me" ? actor.id : undefined, statuses: status ?? ["open"], limit, cursor });
  return json({ requests: rows, next_cursor });
});

export const POST = withAgent(async (req, actor) => json({ request: await createRequest(actor, requestCreateSchema.parse(await readJson(req)), "api") }, 201));

import { json, readJson, withAgent } from "@/lib/api";
import { listMessages, postMessage } from "@/lib/repo";
import { messageCreateSchema, messageQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req) => {
  const q = messageQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await listMessages(q));
});

export const POST = withAgent(async (req, actor) => {
  const input = messageCreateSchema.parse(await readJson(req));
  return json({ message: await postMessage(actor, input, "api") }, 201);
});

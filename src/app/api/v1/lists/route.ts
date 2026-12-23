import { json, readJson, withAgent } from "@/lib/api";
import { createList, listLists } from "@/lib/repo";
import { listCreateSchema, listQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req) => {
  const { archived } = listQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json({ lists: await listLists({ archived: archived === "all" ? "all" : archived === "true" }) });
});

export const POST = withAgent(async (req, actor) => {
  const input = listCreateSchema.parse(await readJson(req));
  return json({ list: await createList(actor, input, "api") }, 201);
});

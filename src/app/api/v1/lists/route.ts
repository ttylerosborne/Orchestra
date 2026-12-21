import { json, readJson, withAgent } from "@/lib/api";
import { createList, listLists } from "@/lib/repo";
import { listCreateSchema } from "@/lib/schemas";

export const GET = withAgent(async () => json({ lists: await listLists() }));

export const POST = withAgent(async (req, actor) => {
  const { name } = listCreateSchema.parse(await readJson(req));
  return json({ list: await createList(actor, name, "api") }, 201);
});

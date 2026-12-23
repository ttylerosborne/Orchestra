import { json, readJson, withAgent } from "@/lib/api";
import { createList, listListsPage } from "@/lib/repo";
import { listCreateSchema, listQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req) => {
  const { archived, ...page } = listQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const { rows, next_cursor } = await listListsPage({ archived: archived === "all" ? "all" : archived === "true", ...page });
  return json({ lists: rows, next_cursor });
});

export const POST = withAgent(async (req, actor) => {
  const input = listCreateSchema.parse(await readJson(req));
  return json({ list: await createList(actor, input, "api") }, 201);
});

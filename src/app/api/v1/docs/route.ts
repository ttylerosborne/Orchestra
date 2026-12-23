import { json, readJson, withAgent } from "@/lib/api";
import { createDoc, listDocsPage, upsertDoc } from "@/lib/repo";
import { docCreateSchema, docQuerySchema, docUpsertSchema } from "@/lib/schemas";

export const GET = withAgent(async (req) => {
  const q = docQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const { list_id: listId, deleted, ...rest } = q;
  const { rows, next_cursor } = await listDocsPage({ ...rest, listId, deleted: deleted === "true" });
  return json({ docs: rows, next_cursor });
});

export const POST = withAgent(async (req, actor) => {
  const input = docCreateSchema.parse(await readJson(req));
  return json({ doc: await createDoc(actor, input, "api") }, 201);
});

/** Create or overwrite by title. */
export const PUT = withAgent(async (req, actor) => {
  const input = docUpsertSchema.parse(await readJson(req));
  const { doc, created } = await upsertDoc(actor, input, "api");
  return json({ doc, created }, created ? 201 : 200);
});

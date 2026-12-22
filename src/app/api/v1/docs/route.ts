import { z } from "zod";
import { json, readJson, withAgent } from "@/lib/api";
import { createDoc, listDocs, upsertDoc } from "@/lib/repo";
import { docCreateSchema, docUpsertSchema } from "@/lib/schemas";

const querySchema = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  q: z.string().max(200).optional(),
  list_id: z.string().uuid().optional(),
  deleted: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export const GET = withAgent(async (req) => {
  const q = querySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const docs = await listDocs({ title: q.title, q: q.q, listId: q.list_id, deleted: q.deleted === "true", limit: q.limit });
  return json({ docs });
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

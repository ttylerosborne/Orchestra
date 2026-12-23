import { json, withAgent } from "@/lib/api";
import { attachmentIds, getDoc, listActivityPage } from "@/lib/repo";
import { docActivityQuerySchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (req, _actor, { params }) => {
  const page = docActivityQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const doc = await getDoc((await params).id, { includeDeleted: true });
  const files = await attachmentIds({ type: "doc", id: doc.id });
  const { rows, next_cursor } = await listActivityPage([doc.id, ...files], page);
  return json({ activity: rows, next_cursor });
});

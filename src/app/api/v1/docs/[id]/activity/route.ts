import { json, withAgent } from "@/lib/api";
import { attachmentIds, getDoc, listActivity } from "@/lib/repo";
import { docActivityQuerySchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (req, _actor, { params }) => {
  const { limit } = docActivityQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const doc = await getDoc((await params).id, { includeDeleted: true });
  const files = await attachmentIds({ type: "doc", id: doc.id });
  return json({ activity: await listActivity([doc.id, ...files], limit) });
});

import { json, readJson, withAgent } from "@/lib/api";
import { deleteDoc, getDoc, updateDoc } from "@/lib/repo";
import { docUpdateSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => json({ doc: await getDoc((await params).id) }));

export const PATCH = withAgent<Ctx>(async (req, actor, { params }) => {
  const patch = docUpdateSchema.parse(await readJson(req));
  return json({ doc: await updateDoc(actor, (await params).id, patch, "api") });
});

export const DELETE = withAgent<Ctx>(async (_req, actor, { params }) => {
  await deleteDoc(actor, (await params).id, "api");
  return new Response(null, { status: 204 });
});

import { json, withAgent } from "@/lib/api";
import { deleteFile, getFile } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => json({ file: await getFile((await params).id) }));

export const DELETE = withAgent<Ctx>(async (_req, actor, { params }) => {
  await deleteFile(actor, (await params).id, "api");
  return new Response(null, { status: 204 });
});

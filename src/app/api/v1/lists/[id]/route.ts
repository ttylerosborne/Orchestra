import { json, readJson, withAgent } from "@/lib/api";
import { getList, updateList } from "@/lib/repo";
import { listUpdateSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => json({ list: await getList((await params).id) }));

export const PATCH = withAgent<Ctx>(async (req, actor, { params }) => {
  const patch = listUpdateSchema.parse(await readJson(req));
  return json({ list: await updateList(actor, (await params).id, patch, "api") });
});

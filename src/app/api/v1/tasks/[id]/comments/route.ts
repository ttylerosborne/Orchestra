import { json, readJson, withAgent } from "@/lib/api";
import { addComment, getTask, listComments } from "@/lib/repo";
import { commentCreateSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => {
  const task = await getTask((await params).id);
  return json({ comments: await listComments(task.id) });
});

export const POST = withAgent<Ctx>(async (req, actor, { params }) => {
  const { body_md } = commentCreateSchema.parse(await readJson(req));
  return json({ comment: await addComment(actor, (await params).id, body_md, "api") }, 201);
});

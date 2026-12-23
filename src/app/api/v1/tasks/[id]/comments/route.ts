import { json, readJson, withAgent } from "@/lib/api";
import { addComment, getTask, listCommentsPage } from "@/lib/repo";
import { commentCreateSchema, pageQuerySchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (req, _actor, { params }) => {
  const page = pageQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const task = await getTask((await params).id);
  const { rows, next_cursor } = await listCommentsPage(task.id, page);
  return json({ comments: rows, next_cursor });
});

export const POST = withAgent<Ctx>(async (req, actor, { params }) => {
  const { body_md } = commentCreateSchema.parse(await readJson(req));
  return json({ comment: await addComment(actor, (await params).id, body_md, "api") }, 201);
});

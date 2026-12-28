import { json, withAgent } from "@/lib/api";
import { attachmentIds, getTask, listActivityPage, listComments, listRequestsAbout } from "@/lib/repo";
import { taskActivityQuerySchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (req, _actor, { params }) => {
  const page = taskActivityQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const task = await getTask((await params).id);
  const [comments, files, requests] = await Promise.all([listComments(task.id), attachmentIds({ type: "task", id: task.id }), listRequestsAbout("task", task.id)]);
  const { rows, next_cursor } = await listActivityPage([task.id, ...comments.map((c) => c.id), ...files, ...requests.map((r) => r.id)], page);
  return json({ activity: rows, next_cursor });
});

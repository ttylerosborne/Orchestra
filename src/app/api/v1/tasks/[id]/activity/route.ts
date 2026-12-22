import { json, withAgent } from "@/lib/api";
import { attachmentIds, getTask, listActivity, listComments } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => {
  const task = await getTask((await params).id);
  const [comments, files] = await Promise.all([listComments(task.id), attachmentIds({ type: "task", id: task.id })]);
  return json({ activity: await listActivity([task.id, ...comments.map((c) => c.id), ...files]) });
});

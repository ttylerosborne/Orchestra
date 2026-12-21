import { json, withAgent } from "@/lib/api";
import { getTask, listActivity, listComments } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => {
  const task = await getTask((await params).id);
  const comments = await listComments(task.id);
  return json({ activity: await listActivity([task.id, ...comments.map((c) => c.id)]) });
});

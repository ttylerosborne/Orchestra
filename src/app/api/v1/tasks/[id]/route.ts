import { json, readJson, withAgent } from "@/lib/api";
import { deleteTask, getTask, listTasks, updateTask } from "@/lib/repo";
import { taskUpdateSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => {
  const task = await getTask((await params).id);
  const subtasks = task.parent_id ? [] : await listTasks({ parentId: task.id });
  return json({ task, subtasks });
});

export const PATCH = withAgent<Ctx>(async (req, actor, { params }) => {
  const patch = taskUpdateSchema.parse(await readJson(req));
  return json({ task: await updateTask(actor, (await params).id, patch, "api") });
});

export const DELETE = withAgent<Ctx>(async (_req, actor, { params }) => {
  await deleteTask(actor, (await params).id, "api");
  return new Response(null, { status: 204 });
});

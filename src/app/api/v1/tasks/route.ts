import { json, readJson, withAgent } from "@/lib/api";
import { createTask, listDeletedTasks, listTasks } from "@/lib/repo";
import { taskCreateSchema, taskQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req) => {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const q = taskQuerySchema.parse(params);
  const tasks = await (q.deleted === "true" ? listDeletedTasks : listTasks)({
    listId: q.list_id,
    parentId: q.parent_id ?? (q.top_level === "true" ? null : undefined),
    statuses: q.status,
    priorities: q.priority,
    due: q.due,
    dueOnOrBefore: q.due_before,
    sort: q.sort,
    q: q.q,
    limit: q.limit,
  });
  return json({ tasks });
});

export const POST = withAgent(async (req, actor) => {
  const input = taskCreateSchema.parse(await readJson(req));
  return json({ task: await createTask(actor, input, "api") }, 201);
});

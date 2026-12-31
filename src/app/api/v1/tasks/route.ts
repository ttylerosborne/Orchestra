import { json, readJson, withAgent } from "@/lib/api";
import { createTask, listDeletedTasks, listTasksPage } from "@/lib/repo";
import { taskCreateSchema, taskQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req, actor) => {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const q = taskQuerySchema.parse(params);
  const { rows, next_cursor } = await (q.deleted === "true" ? listDeletedTasks : listTasksPage)({
    listId: q.list_id,
    parentId: q.parent_id ?? (q.top_level === "true" ? null : undefined),
    statuses: q.status,
    priorities: q.priority,
    due: q.due,
    dueOnOrBefore: q.due_before,
    claimed: q.claimed === "me" ? { by: actor.id } : q.claimed,
    sort: q.sort,
    q: q.q,
    limit: q.limit,
    cursor: q.cursor,
  });
  return json({ tasks: rows, next_cursor });
});

export const POST = withAgent(async (req, actor) => {
  const input = taskCreateSchema.parse(await readJson(req));
  return json({ task: await createTask(actor, input, "api") }, 201);
});

import { z } from "zod";
import { json, readJson, withAgent } from "@/lib/api";
import { createTask, listTasks } from "@/lib/repo";
import { STATUSES, taskCreateSchema } from "@/lib/schemas";

const querySchema = z.object({
  list_id: z.string().uuid().optional(),
  parent_id: z.string().uuid().optional(),
  top_level: z.enum(["true", "false"]).optional(),
  status: z
    .string()
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(STATUSES)))
    .optional(),
  due_before: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export const GET = withAgent(async (req) => {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const q = querySchema.parse(params);
  const tasks = await listTasks({
    listId: q.list_id,
    parentId: q.parent_id ?? (q.top_level === "true" ? null : undefined),
    statuses: q.status,
    dueOnOrBefore: q.due_before,
    q: q.q,
    limit: q.limit,
  });
  return json({ tasks });
});

export const POST = withAgent(async (req, actor) => {
  const input = taskCreateSchema.parse(await readJson(req));
  return json({ task: await createTask(actor, input, "api") }, 201);
});

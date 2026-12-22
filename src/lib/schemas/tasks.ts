import { z } from "zod";

export const STATUSES = ["todo", "doing", "waiting", "done"] as const;
export const PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type Status = (typeof STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  todo: "To do",
  doing: "Doing",
  waiting: "Waiting",
  done: "Done",
};

// Filters for task lists, shared by the list screen's URL and GET /api/v1/tasks.
// "week" is today through Sunday. "overdue" never includes done tasks.
export const DUE_FILTERS = ["overdue", "today", "week", "none"] as const;
export const PRIORITY_FILTERS = [...PRIORITIES, "none"] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];
export type PriorityFilter = (typeof PRIORITY_FILTERS)[number];

/** A comma separated query value, such as "urgent,high". */
const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)));

export const taskQuerySchema = z.object({
  list_id: z.string().uuid().optional(),
  parent_id: z.string().uuid().optional(),
  top_level: z.enum(["true", "false"]).optional(),
  status: csv(STATUSES).optional(),
  priority: csv(PRIORITY_FILTERS).optional(),
  due: z.enum(DUE_FILTERS).optional(),
  sort: z.enum(["priority", "manual"]).optional(),
  deleted: z.enum(["true", "false"]).optional(),
  due_before: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");

export const taskCreateSchema = z.object({
  list_id: z.string().uuid().optional(),
  parent_id: z.string().uuid().nullish(),
  title: z.string().trim().min(1).max(500),
  notes_md: z.string().max(100_000).optional(),
  status: z.enum(STATUSES).optional(),
  priority: z.enum(PRIORITIES).nullish(),
  due_date: dateStr.nullish(),
});
export type TaskCreate = z.infer<typeof taskCreateSchema>;

export const taskUpdateSchema = z
  .object({
    list_id: z.string().uuid(),
    /** Makes the task a subtask of this one, or a normal task when null. */
    parent_id: z.string().uuid().nullable(),
    title: z.string().trim().min(1).max(500),
    notes_md: z.string().max(100_000),
    status: z.enum(STATUSES),
    priority: z.enum(PRIORITIES).nullable(),
    due_date: dateStr.nullable(),
    position: z.number(),
    /** Put the task right after this one, or first when null. Easier than working out a position. */
    after_id: z.string().uuid().nullable(),
  })
  .partial()
  .refine((v) => v.position === undefined || v.after_id === undefined, "send position or after_id, not both")
  .refine((v) => Object.keys(v).length > 0, "nothing to update");
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

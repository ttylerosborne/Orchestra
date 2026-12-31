import { z } from "zod";
import { paging } from "./paging";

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

/** Whether an agent has claimed a task. "me" is whoever is asking. */
export const CLAIM_FILTERS = ["me", "none", "any"] as const;
export type ClaimFilter = (typeof CLAIM_FILTERS)[number];

const dateStr = z.iso.date("use a real date, as YYYY-MM-DD");

/** A comma separated query value, such as "todo,doing". */
const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)));

export const taskQuerySchema = z.object({
  list_id: z.string().uuid().optional(),
  parent_id: z.string().uuid().optional().describe("Only the subtasks of this task"),
  top_level: z.enum(["true", "false"]).optional().describe("true leaves out subtasks. Ignored when parent_id is set"),
  status: csv(STATUSES).optional().describe(`One or more of ${STATUSES.join(", ")}, comma separated`),
  priority: csv(PRIORITY_FILTERS).optional().describe(`One or more of ${PRIORITY_FILTERS.join(", ")}, comma separated. none means no priority`),
  due: z.enum(DUE_FILTERS).optional().describe("week is today through Sunday. overdue leaves out done tasks. none means no due date"),
  claimed: z.enum(CLAIM_FILTERS).optional().describe("me is the tasks you have claimed, none is the ones nobody has, any is the ones some agent has"),
  sort: z.enum(["priority", "manual"]).optional().describe("priority if left out. manual is the order tasks were dragged into"),
  deleted: z.enum(["true", "false"]).optional().describe("true finds only deleted tasks, last deleted first, and ignores sort"),
  due_before: dateStr.optional().describe("Due on or before this date"),
  q: z.string().max(200).optional().describe("Full-text search"),
  ...paging(200, 500),
});

export const taskActivityQuerySchema = z.object(paging(100, 200));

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
    parent_id: z.string().uuid().nullable().describe("Makes the task a subtask of this one, or a normal task when null"),
    title: z.string().trim().min(1).max(500),
    notes_md: z.string().max(100_000),
    status: z.enum(STATUSES),
    priority: z.enum(PRIORITIES).nullable(),
    due_date: dateStr.nullable(),
    position: z.number(),
    after_id: z.string().uuid().nullable().describe("Puts the task right after this one in the same list, or first when null. Easier than working out a position"),
  })
  .partial()
  .refine((v) => v.position === undefined || v.after_id === undefined, "send position or after_id, not both")
  .refine((v) => Object.keys(v).length > 0, "nothing to update");
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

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
    title: z.string().trim().min(1).max(500),
    notes_md: z.string().max(100_000),
    status: z.enum(STATUSES),
    priority: z.enum(PRIORITIES).nullable(),
    due_date: dateStr.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "nothing to update");
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

export const commentCreateSchema = z.object({ body_md: z.string().trim().min(1).max(20_000) });
export const listCreateSchema = z.object({ name: z.string().trim().min(1).max(120) });
export const agentCreateSchema = z.object({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, "lowercase letters, numbers, - or _"),
  display_name: z.string().trim().min(1).max(60),
});

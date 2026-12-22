import { z } from "zod";
import type { Comment, Task } from "../repo/types";
import { commentCreateSchema, PRIORITIES, STATUSES, taskCreateSchema, taskQuerySchema, taskUpdateSchema } from "../schemas";
import { backlinksField } from "./links";
import { activitySchema, actorSchema, timestamp, uuid } from "./shared";
import type { Operations } from "./types";

const taskSchema = z.strictObject({
  id: uuid,
  number: z.int(),
  list_id: uuid,
  list_name: z.string(),
  parent_id: uuid.nullable().describe("Set on a subtask"),
  title: z.string(),
  notes_md: z.string(),
  status: z.enum(STATUSES),
  priority: z.enum(PRIORITIES).nullable(),
  due_date: z.iso.date().nullable(),
  completed_at: timestamp.nullable(),
  created_at: timestamp,
  updated_at: timestamp,
  created_by: uuid,
  updated_by: uuid,
  subtask_count: z.int(),
  subtask_done: z.int(),
}) satisfies z.ZodType<Task>;

const commentSchema = z.strictObject({
  id: uuid,
  task_id: uuid,
  body_md: z.string(),
  created_at: timestamp,
  author: actorSchema,
}) satisfies z.ZodType<Comment>;

export const taskComponents = { Task: taskSchema, Comment: commentSchema };
export const taskRef = "The task's uuid or its number";

export const taskOperations = {
  "GET /api/v1/tasks": {
    id: "listTasks",
    tag: "Tasks",
    summary: "Find tasks",
    query: taskQuerySchema,
    success: { 200: z.strictObject({ tasks: z.array(taskSchema) }) },
  },
  "POST /api/v1/tasks": {
    id: "createTask",
    tag: "Tasks",
    summary: "Create a task or a subtask",
    description: "A subtask (parent_id) goes in its parent's list. Without list_id or parent_id, the task goes in the first list.",
    body: taskCreateSchema,
    success: { 201: z.strictObject({ task: taskSchema }) },
    errors: [404],
  },
  "GET /api/v1/tasks/:id": {
    id: "getTask",
    tag: "Tasks",
    summary: "One task with its subtasks and what mentions it",
    ref: taskRef,
    success: { 200: z.strictObject({ task: taskSchema, subtasks: z.array(taskSchema), backlinks: backlinksField }) },
  },
  "PATCH /api/v1/tasks/:id": {
    id: "updateTask",
    tag: "Tasks",
    summary: "Change a task",
    description: "Send only the fields to change, and at least one. Moving a task to another list takes its subtasks along.",
    ref: taskRef,
    body: taskUpdateSchema,
    success: { 200: z.strictObject({ task: taskSchema }) },
  },
  "DELETE /api/v1/tasks/:id": {
    id: "deleteTask",
    tag: "Tasks",
    summary: "Delete a task and its subtasks",
    ref: taskRef,
    success: { 204: null },
  },
  "GET /api/v1/tasks/:id/comments": {
    id: "listTaskComments",
    tag: "Tasks",
    summary: "Comments on a task, oldest first",
    ref: taskRef,
    success: { 200: z.strictObject({ comments: z.array(commentSchema) }) },
  },
  "POST /api/v1/tasks/:id/comments": {
    id: "addTaskComment",
    tag: "Tasks",
    summary: "Add a comment",
    ref: taskRef,
    body: commentCreateSchema,
    success: { 201: z.strictObject({ comment: commentSchema }) },
  },
  "GET /api/v1/tasks/:id/activity": {
    id: "listTaskActivity",
    tag: "Tasks",
    summary: "Who changed what on a task, its comments and its files, newest first",
    ref: taskRef,
    success: { 200: z.strictObject({ activity: z.array(activitySchema) }) },
  },
} satisfies Operations;

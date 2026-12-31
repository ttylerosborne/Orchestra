import { z } from "zod";
import type { Comment, DeletedTask, Task, TodayView } from "../repo/types";
import { commentCreateSchema, PRIORITIES, STATUSES, pageQuerySchema, taskActivityQuerySchema, taskCreateSchema, taskQuerySchema, taskUpdateSchema } from "../schemas";
import { backlinksField } from "./links";
import { messageSchema } from "./messages";
import { activitySchema, actorSchema, nextCursor, timestamp, uuid } from "./shared";
import type { Operations } from "./types";

export const taskSchema = z.strictObject({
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
  position: z.number().describe("Order within its list, lowest first"),
  completed_at: timestamp.nullable(),
  created_at: timestamp,
  updated_at: timestamp,
  created_by: uuid,
  updated_by: uuid,
  claimed_by: actorSchema.nullable().describe("The agent that has this task. Null when nobody has claimed it"),
  claimed_at: timestamp.nullable(),
  subtask_count: z.int(),
  subtask_done: z.int(),
}) satisfies z.ZodType<Task>;

const deletedTaskSchema = taskSchema.extend({
  list_archived: z.boolean(),
  deleted_at: timestamp,
  deleted_by: actorSchema,
  deleted_subtask_count: z.int().describe("Subtasks deleted along with it, which a restore brings back"),
}) satisfies z.ZodType<DeletedTask>;

export const commentSchema = z.strictObject({
  id: uuid,
  task_id: uuid,
  body_md: z.string(),
  created_at: timestamp,
  author: actorSchema,
}) satisfies z.ZodType<Comment>;

export const taskComponents = { Task: taskSchema, DeletedTask: deletedTaskSchema, Comment: commentSchema };
export const taskRef = "The task's uuid or its number";

export const taskOperations = {
  "GET /api/v1/today": {
    id: "getToday",
    tag: "Tasks",
    summary: "The Today screen: agent replies the owner has not read, and what is overdue, due today, in progress and waiting",
    description: "Today is worked out in the owner's time zone. A task shows once, in the first group it fits. Each group holds up to 200 tasks, most urgent first.",
    success: {
      200: z.strictObject({
        date: z.iso.date(),
        open_requests: z.int().describe("How many questions from agents wait for the owner. GET /api/v1/requests?from=everyone lists them"),
        agent_replies: z.array(messageSchema).describe("Replies to the owner and mentions of the owner that the owner has not read in the feed, oldest first, up to 200"),
        overdue: z.array(taskSchema),
        due_today: z.array(taskSchema),
        doing: z.array(taskSchema),
        waiting: z.array(taskSchema),
      }) satisfies z.ZodType<TodayView>,
    },
  },
  "GET /api/v1/tasks": {
    id: "listTasks",
    tag: "Tasks",
    summary: "Find tasks",
    description: "With deleted=true, each task also says who deleted it and when.",
    query: taskQuerySchema,
    success: { 200: z.strictObject({ tasks: z.array(z.union([taskSchema, deletedTaskSchema])), next_cursor: nextCursor }) },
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
    description: "Send only the fields to change, and at least one. Moving a task to another list takes its subtasks along. Setting status to todo ends the claim on the task, and gives a 409 if another agent has it and it isn't done.",
    ref: taskRef,
    body: taskUpdateSchema,
    success: { 200: z.strictObject({ task: taskSchema }) },
    errors: [409],
  },
  "DELETE /api/v1/tasks/:id": {
    id: "deleteTask",
    tag: "Tasks",
    summary: "Delete a task and its subtasks",
    description: "They can be restored.",
    ref: taskRef,
    success: { 204: null },
  },
  "POST /api/v1/tasks/:id/restore": {
    id: "restoreTask",
    tag: "Tasks",
    summary: "Bring back a deleted task and the subtasks deleted with it",
    description: "Does nothing to a task that isn't deleted. A deleted subtask needs its parent restored first.",
    ref: taskRef,
    success: { 200: z.strictObject({ task: taskSchema }) },
    errors: [400],
  },
  "POST /api/v1/tasks/:id/claim": {
    id: "claimTask",
    tag: "Tasks",
    summary: "Take a task, so other agents leave it alone",
    description:
      "It moves from todo to doing. Claiming one you already have changes nothing. 409 if another agent has it, or it is not in todo: a task in doing or waiting may be someone's even when nobody claimed it. " +
      "When two agents claim at the same moment, one gets it and the other gets the 409. The claim stays when the task is done, and goes when it is set back to todo.",
    ref: taskRef,
    success: { 200: z.strictObject({ task: taskSchema }) },
    errors: [409],
  },
  "POST /api/v1/tasks/:id/release": {
    id: "releaseTask",
    tag: "Tasks",
    summary: "Let go of a task you claimed",
    description: "It goes back to todo, unless it is done. Releasing one that nobody has changes nothing. 409 if another agent has it: only that agent or the owner can release it.",
    ref: taskRef,
    success: { 200: z.strictObject({ task: taskSchema }) },
    errors: [409],
  },
  "GET /api/v1/tasks/:id/comments": {
    id: "listTaskComments",
    tag: "Tasks",
    summary: "Comments on a task, oldest first",
    ref: taskRef,
    query: pageQuerySchema,
    success: { 200: z.strictObject({ comments: z.array(commentSchema), next_cursor: nextCursor }) },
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
    query: taskActivityQuerySchema,
    success: { 200: z.strictObject({ activity: z.array(activitySchema), next_cursor: nextCursor }) },
  },
} satisfies Operations;

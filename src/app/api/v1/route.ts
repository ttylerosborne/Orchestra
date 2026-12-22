import { json, publicActor, withAgent } from "@/lib/api";
import { LIST_COLORS } from "@/lib/schemas";

export const GET = withAgent(async (_req, actor) =>
  json({
    name: "Orchestra agent API",
    you: publicActor(actor),
    endpoints: {
      "GET /api/v1/me": "Who this key belongs to",
      "GET /api/v1/lists": "Lists in order. Query: archived (false by default, true, or all)",
      "POST /api/v1/lists": "Create a list. Body: { name, color? }",
      "GET /api/v1/lists/:id": "One list, archived or not",
      "PATCH /api/v1/lists/:id":
        "Update. Body: any of { name, color, archived, position, after_id }. Archiving hides a list and its tasks, and archived: false brings them back",
      "GET /api/v1/tasks": "Tasks. Query: list_id, status (comma separated: todo,doing,waiting,done), parent_id, top_level=true, priority (comma separated: urgent,high,normal,low,none), due (overdue, today, week = today through Sunday, none = no date), due_before=YYYY-MM-DD, deleted=true (only deleted ones, last deleted first, with who and when), sort (priority by default, or manual = the order tasks were dragged into), q (full-text), limit",
      "POST /api/v1/tasks": "Create a task. Body: { title, list_id?, parent_id?, notes_md?, status?, priority?, due_date? }",
      "GET /api/v1/tasks/:id": "One task with its subtasks. :id is the uuid or the task number",
      "PATCH /api/v1/tasks/:id": "Update. Body: any of { title, notes_md, status, priority, due_date, list_id, parent_id, position, after_id }. parent_id makes it a subtask, or a normal task when null. after_id puts the task right after another in the same list, or first when null. Moving a task to another list_id takes its subtasks along",
      "DELETE /api/v1/tasks/:id": "Delete a task and its subtasks. They can be restored",
      "POST /api/v1/tasks/:id/restore": "Bring back a deleted task and the subtasks deleted with it",
      "GET /api/v1/tasks/:id/comments": "Comments on a task",
      "POST /api/v1/tasks/:id/comments": "Add a comment. Body: { body_md }",
      "GET /api/v1/tasks/:id/activity": "Change history: who changed what",
      "GET /api/v1/docs": "Docs without their bodies, last changed first. Query: title (exact, ignores case), q (full-text), list_id, deleted=true (only deleted ones), limit",
      "POST /api/v1/docs": "Create a doc. Body: { title, body_md?, list_id? }",
      "PUT /api/v1/docs": "Create a doc, or overwrite the one with the same title (ignores case). Body: { title, body_md, list_id? }. 201 if it was created, 200 if not",
      "GET /api/v1/docs/:id": "One doc with its body. :id is the uuid or the doc number (docs and tasks are numbered separately)",
      "PATCH /api/v1/docs/:id": "Update. Body: any of { title, body_md, list_id }",
      "DELETE /api/v1/docs/:id": "Delete a doc. It can be restored",
      "POST /api/v1/docs/:id/restore": "Bring back a deleted doc",
      "GET /api/v1/docs/:id/activity": "Change history, newest first. An edit has the old body in changes.body_md.from, so PATCH that back to undo it. Query: limit (default 20, max 100)",
    },
    values: {
      status: ["todo", "doing", "waiting", "done"],
      priority: ["urgent", "high", "normal", "low", null],
      list_color: [...LIST_COLORS, null],
    },
  }),
);

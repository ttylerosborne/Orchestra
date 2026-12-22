import { json, publicActor, withAgent } from "@/lib/api";

export const GET = withAgent(async (_req, actor) =>
  json({
    name: "Orchestra agent API",
    you: publicActor(actor),
    endpoints: {
      "GET /api/v1/me": "Who this key belongs to",
      "GET /api/v1/lists": "All lists",
      "POST /api/v1/lists": "Create a list. Body: { name }",
      "GET /api/v1/tasks": "Tasks. Query: list_id, status (comma separated: todo,doing,waiting,done), parent_id, top_level=true, due_before=YYYY-MM-DD, q (full-text), limit",
      "POST /api/v1/tasks": "Create a task. Body: { title, list_id?, parent_id?, notes_md?, status?, priority?, due_date? }",
      "GET /api/v1/tasks/:id": "One task with its subtasks. :id is the uuid or the task number",
      "PATCH /api/v1/tasks/:id": "Update. Body: any of { title, notes_md, status, priority, due_date, list_id }",
      "DELETE /api/v1/tasks/:id": "Delete a task and its subtasks",
      "GET /api/v1/tasks/:id/comments": "Comments on a task",
      "POST /api/v1/tasks/:id/comments": "Add a comment. Body: { body_md }",
      "GET /api/v1/tasks/:id/activity": "Change history: who changed what",
      "GET /api/v1/messages": "The feed, oldest first. Returns the newest page and has_more. Query: before or after (a message id), limit (default 50, max 200)",
      "POST /api/v1/messages": "Post to the feed. @handle mentions an agent or the owner. Replying to a message that mentioned you marks that mention replied. Body: { body_md, reply_to_id? }",
      "GET /api/v1/inbox": "Messages that mention you and that you have not replied to, oldest first. Query: status (comma separated: pending,delivered,seen,replied,failed), limit (default 50, max 200)",
      "PATCH /api/v1/inbox/:id": "Acknowledge a mention from your inbox. Body: { status: seen or replied }",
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
      mention_status: ["pending", "delivered", "seen", "replied", "failed"],
    },
  }),
);

import { db, tx, type Via } from "../db";
import { saveLinks } from "./links";
import { getTask } from "./tasks";
import type { Actor, Comment } from "./types";

export async function listComments(taskId: string): Promise<Comment[]> {
  const sql = db();
  return sql<Comment[]>`
    select c.id, c.task_id, c.body_md, c.created_at,
      json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as author
    from comments c join actors a on a.id = c.author_id
    where c.task_id = ${taskId}
    order by c.created_at`;
}

export async function addComment(actor: Actor, taskRef: string, body: string, via: Via): Promise<Comment> {
  const task = await getTask(taskRef);
  const id = await tx(via, async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into comments (task_id, author_id, body_md) values (${task.id}, ${actor.id}, ${body}) returning id`;
    await saveLinks(sql, { type: "comment", id: row.id }, body);
    return row.id;
  });
  const all = await listComments(task.id);
  return all.find((c) => c.id === id)!;
}

import { db, tx, type Via } from "../db";
import { parseRefs } from "../refs";
import { saveLinks } from "./links";
import { fetchPage, type Page, type PageQuery, type Sort } from "./page";
import { getTask } from "./tasks";
import type { Actor, Comment } from "./types";

const OLDEST_FIRST: Sort = { name: "oldest", dir: "asc", columns: [["c.created_at", "timestamptz"], ["c.id", "uuid"]] };

function selectComments(where: ReturnType<ReturnType<typeof db>>, page: PageQuery = {}) {
  return fetchPage<Comment>(OLDEST_FIRST, page, ({ key, after, tail }) => db()`
    select c.id, c.task_id, c.body_md, c.created_at,
      json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as author, ${key}
    from comments c join actors a on a.id = c.author_id
    where ${where} ${after}
    ${tail}`);
}

export async function listComments(taskId: string): Promise<Comment[]> {
  return (await listCommentsPage(taskId)).rows;
}

export async function listCommentsPage(taskId: string, page: PageQuery = {}): Promise<Page<Comment>> {
  return selectComments(db()`c.task_id = ${taskId}`, page);
}

/** Internal, not re-exported. */
export const commentsById = async (ids: string[]): Promise<Comment[]> => (await selectComments(db()`c.id in ${db()(ids)}`)).rows;

export async function addComment(actor: Actor, taskRef: string, body: string, via: Via): Promise<Comment> {
  const task = await getTask(taskRef);
  const refs = parseRefs(body);
  const id = await tx(via, async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into comments (task_id, author_id, body_md) values (${task.id}, ${actor.id}, ${body}) returning id`;
    await saveLinks(sql, { type: "comment", id: row.id }, refs);
    return row.id;
  });
  const all = await listComments(task.id);
  return all.find((c) => c.id === id)!;
}

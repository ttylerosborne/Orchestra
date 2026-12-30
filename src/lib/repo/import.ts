// Writing data that comes from another system, for scripts/import. Unlike the rest of the data layer this keeps the
// dates and authors things had there. History says when the import wrote them, with via = system.
import type { PendingQuery, Row, Sql, TransactionSql } from "postgres";
import { db, tx } from "../db";
import type { Ref } from "../refs";
import type { Priority, Status } from "../schemas";
import { saveLinks } from "./links";
import type { Actor } from "./types";

export type ImportList = { id: string; source_id: string; name: string; archived: boolean };
export type ImportTask = {
  id: string;
  source_id: string;
  number: number;
  list_id: string;
  parent_id: string | null;
  title: string;
  notes_md: string;
  status: Status;
  priority: Priority | null;
  due_date: string | null;
  completed_at: Date | null;
};
export type NewImportTask = ImportTask & { position: number; created_by: string; created_at: Date; updated_at: Date; refs: Ref[] };
export type NewImportComment = { id: string; source_id: string; task_id: string; author_id: string; body_md: string; created_at: Date; refs: Ref[] };

/** The columns of a new row, without the links, which go in a table of their own. */
function columns<T extends { refs: Ref[] }>(row: T, more: object) {
  const values: Partial<T> = { ...row, ...more };
  delete values.refs;
  return values;
}

/** What an earlier import left behind. Edited means someone changed it in Orchestra since, so an import must not. */
export type Imported = {
  lists: (ImportList & { edited: boolean })[];
  /** The creator is "me" for the owner, and otherwise a handle. */
  tasks: (ImportTask & { creator: string; edited: boolean; deleted: boolean; has_own_subtasks: boolean })[];
  comments: { source_id: string; body_hash: string }[];
  actors: Pick<Actor, "id" | "handle" | "kind">[];
  /** Names of the lists that were made here. */
  own_lists: string[];
};

/** Whether someone changed a row in Orchestra, which an import never does over. Moving it around in its list doesn't count. */
const editedHere = (sql: Sql | TransactionSql, type: "list" | "task", id: PendingQuery<Row[]> | string) => sql`exists (
  select 1 from activity_log g where g.entity_type = ${type} and g.entity_id = ${id} and g.via <> 'system' and g.action <> 'reordered')`;

/** Reads only, which the database enforces. */
export async function readImported(source: string): Promise<Imported> {
  return (await db().begin("isolation level repeatable read read only", async (sql) => {
    const edited = (type: "list" | "task", id: string) => editedHere(sql, type, sql.unsafe(id));
    const lists = await sql<Imported["lists"]>`
      select l.id, l.source_id, l.name, l.archived, ${edited("list", "l.id")} as edited from lists l where l.source = ${source}`;
    const tasks = await sql<Imported["tasks"]>`
      select t.id, t.source_id, t.number::int as number, t.list_id, t.parent_id, t.title, t.notes_md, t.status, t.priority,
        to_char(t.due_date, 'YYYY-MM-DD') as due_date, t.completed_at, t.deleted_at is not null as deleted, ${edited("task", "t.id")} as edited,
        exists (select 1 from tasks s where s.parent_id = t.id and (s.source is distinct from ${source} or ${edited("task", "s.id")})) as has_own_subtasks,
        case when a.kind = 'human' then 'me' else a.handle end as creator
      from tasks t join actors a on a.id = t.created_by where t.source = ${source}`;
    const comments = await sql<Imported["comments"]>`select source_id, md5(body_md) as body_hash from comments where source = ${source}`;
    const actors = await sql<Imported["actors"]>`select id, handle, kind from actors`;
    const own = await sql<{ name: string }[]>`select name from lists where source is null`;
    return { lists, tasks, comments, actors, own_lists: own.map((l) => l.name) };
  })) as Imported;
}

/** Task numbers for tasks that are about to be written, so their notes can point at each other. */
export async function reserveTaskNumbers(count: number): Promise<number[]> {
  const rows = await db()<{ number: number }[]>`select nextval('task_number_seq')::int as number from generate_series(1, ${count})`;
  return rows.map((r) => r.number);
}

/** Someone who wrote things in the other system and isn't here yet. Has no key, so nobody can sign in as them until Tyler makes one. */
export async function addImportActor(handle: string, name: string, active: boolean): Promise<string> {
  const [row] = await tx("system", (sql) => sql<{ id: string }[]>`
    insert into actors (kind, handle, display_name, active) values ('agent', ${handle}, ${name}, ${active}) returning id`);
  return row.id;
}

export async function insertImportLists(actor: Actor, source: string, lists: ImportList[]) {
  if (!lists.length) return;
  await tx("system", async (sql) => {
    const [{ start }] = await sql<{ start: number }[]>`select coalesce(max(position) + 1, 0) as start from lists`;
    const rows = lists.map((l, i) => ({ ...l, source, position: start + i, created_by: actor.id, updated_by: actor.id }));
    await sql`insert into lists ${sql(rows)}`;
  });
}

/** False when someone changed the list since the import looked, and then it is left alone. */
export async function updateImportList(actor: Actor, { id, name, archived }: ImportList): Promise<boolean> {
  return tx("system", async (sql) => {
    await sql`select 1 from lists where id = ${id} for update`;
    const [{ edited }] = await sql<{ edited: boolean }[]>`select ${editedHere(sql, "list", id)} as edited`;
    if (!edited) await sql`update lists set name = ${name}, archived = ${archived}, updated_by = ${actor.id} where id = ${id}`;
    return !edited;
  });
}

/** All in one transaction, so keep it to a few hundred. Parents have to be there before their subtasks. */
export async function insertImportTasks(actor: Actor, source: string, tasks: NewImportTask[]) {
  await tx("system", async (sql) => {
    await sql`insert into tasks ${sql(tasks.map((t) => columns(t, { source, updated_by: actor.id })))}`;
    for (const t of tasks) if (t.refs.length) await saveLinks(sql, { type: "task", id: t.id }, t.refs);
  });
}

/** False when someone changed the task since the import looked, and then it is left alone. */
export async function updateImportTask(actor: Actor, { id, completed_at, ...t }: ImportTask & { created_by: string }, refs: Ref[]): Promise<boolean> {
  return tx("system", async (sql) => {
    // Locked first, so a change that is being made right now is finished before this looks for it.
    await sql`select 1 from tasks where id = ${id} for update`;
    const [{ edited }] = await sql<{ edited: boolean }[]>`select ${editedHere(sql, "task", id)} as edited`;
    if (edited) return false;
    const values = {
      list_id: t.list_id,
      parent_id: t.parent_id,
      title: t.title,
      notes_md: t.notes_md,
      status: t.status,
      priority: t.priority,
      due_date: t.due_date,
      created_by: t.created_by,
      updated_by: actor.id,
    };
    await sql`update tasks set ${sql(values)} where id = ${id}`;
    // A trigger sets this to now when a task becomes done, so the real time has to come after.
    if (completed_at) await sql`update tasks set completed_at = ${completed_at} where id = ${id}`;
    await sql`update tasks set list_id = ${t.list_id}, updated_by = ${actor.id} where parent_id = ${id} and list_id <> ${t.list_id}`;
    await saveLinks(sql, { type: "task", id }, refs);
    return true;
  });
}

/** All in one transaction, so keep it to a few hundred. */
export async function insertImportComments(source: string, comments: NewImportComment[]) {
  await tx("system", async (sql) => {
    await sql`insert into comments ${sql(comments.map((c) => columns(c, { source })))}`;
    for (const c of comments) if (c.refs.length) await saveLinks(sql, { type: "comment", id: c.id }, c.refs);
  });
}

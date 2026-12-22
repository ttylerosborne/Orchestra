import { endOfWeek, todayInOwnerTz } from "../dates";
import type { TransactionSql } from "postgres";
import { db, tx, type Via } from "../db";
import type { TaskCreate, TaskUpdate } from "../schemas";
import { NotFoundError, ValidationError } from "./errors";
import { defaultListId, getList } from "./lists";
import type { Actor, Task, TaskFilter } from "./types";

const TASK_SELECT = `
  t.id, t.number::int as number, t.list_id, l.name as list_name, t.parent_id, t.title, t.notes_md, t.status, t.priority,
  to_char(t.due_date, 'YYYY-MM-DD') as due_date, t.position, t.completed_at, t.created_at, t.updated_at, t.created_by, t.updated_by,
  (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null) as subtask_count,
  (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null and s.status = 'done') as subtask_done`;

export async function listTasks(f: TaskFilter = {}): Promise<Task[]> {
  const sql = db();
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
  const today = todayInOwnerTz();
  const priorities = f.priorities?.filter((p) => p !== "none") ?? [];
  const noPriority = f.priorities?.includes("none") ?? false;
  return sql<Task[]>`
    select ${sql.unsafe(TASK_SELECT)}
    from tasks t join lists l on l.id = t.list_id
    where t.deleted_at is null and not l.archived
      ${f.listId ? sql`and t.list_id = ${f.listId}` : sql``}
      ${f.parentId === null ? sql`and t.parent_id is null` : f.parentId ? sql`and t.parent_id = ${f.parentId}` : sql``}
      ${f.statuses?.length ? sql`and t.status in ${sql(f.statuses)}` : sql``}
      ${priorities.length || noPriority
        ? sql`and (${priorities.length ? sql`t.priority in ${sql(priorities)}` : sql`false`} or ${noPriority ? sql`t.priority is null` : sql`false`})`
        : sql``}
      ${f.due === "overdue" ? sql`and t.due_date < ${today} and t.status <> 'done'` : sql``}
      ${f.due === "today" ? sql`and t.due_date = ${today}` : sql``}
      ${f.due === "week" ? sql`and t.due_date between ${today} and ${endOfWeek(today)}` : sql``}
      ${f.due === "none" ? sql`and t.due_date is null` : sql``}
      ${f.dueOnOrBefore ? sql`and t.due_date <= ${f.dueOnOrBefore}` : sql``}
      ${f.q ? sql`and t.search @@ websearch_to_tsquery('english', ${f.q})` : sql``}
    order by
      ${f.sort === "manual"
        ? sql``
        : sql`case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 when 'low' then 3 else 4 end, t.due_date nulls last,`}
      t.position, t.number
    limit ${limit}`;
}

/** Open tasks first, matched on part of the title or the start of the number, for a picker. */
export async function suggestTasks(q: string, limit = 8): Promise<Pick<Task, "id" | "number" | "title" | "status">[]> {
  const like = q.replace(/[\\%_]/g, "\\$&");
  return db()<Pick<Task, "id" | "number" | "title" | "status">[]>`
    select t.id, t.number::int as number, t.title, t.status
    from tasks t join lists l on l.id = t.list_id
    where t.deleted_at is null and not l.archived
      and (t.title ilike ${`%${like}%`} or t.number::text like ${`${like}%`})
    order by t.number::text = ${q} desc, t.status = 'done', t.updated_at desc
    limit ${limit}`;
}

/** Accepts a uuid or a task number ("42" or "#42"). */
export async function getTask(ref: string): Promise<Task> {
  const sql = db();
  const num = /^#?\d{1,15}$/.test(ref) ? Number(ref.replace("#", "")) : null;
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ref) ? ref : null;
  if (num === null && !uuid) throw new NotFoundError("task not found");
  const [t] = await sql<Task[]>`
    select ${sql.unsafe(TASK_SELECT)}
    from tasks t join lists l on l.id = t.list_id
    where t.deleted_at is null and ${num !== null ? sql`t.number = ${num}` : sql`t.id = ${uuid}`}`;
  if (!t) throw new NotFoundError("task not found");
  return t;
}

export async function createTask(actor: Actor, input: TaskCreate, via: Via): Promise<Task> {
  let listId = input.list_id;
  if (input.parent_id) {
    const parent = await getTask(input.parent_id);
    if (parent.parent_id) throw new ValidationError("subtasks can only be one level deep");
    listId = parent.list_id;
  }
  if (!listId) listId = await defaultListId(actor, via);
  else await getList(listId);
  const id = await tx(via, async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into tasks (list_id, parent_id, title, notes_md, status, priority, due_date, position, created_by, updated_by)
      values (${listId}, ${input.parent_id ?? null}, ${input.title}, ${input.notes_md ?? ""}, ${input.status ?? "todo"},
        ${input.priority ?? null}, ${input.due_date ?? null},
        coalesce((select max(position) + 1 from tasks where list_id = ${listId!}), 0),
        ${actor.id}, ${actor.id})
      returning id`;
    return row.id;
  });
  return getTask(id);
}

export async function updateTask(actor: Actor, ref: string, patch: TaskUpdate, via: Via): Promise<Task> {
  const task = await getTask(ref);
  if (patch.list_id && patch.list_id !== task.list_id) {
    if (task.parent_id) throw new ValidationError("move the parent task instead");
    await getList(patch.list_id);
  }
  const allowed = ["list_id", "title", "notes_md", "status", "priority", "due_date", "position"] as const;
  const values: Record<string, unknown> = { updated_by: actor.id };
  for (const k of allowed) if (k in patch) values[k] = patch[k as keyof TaskUpdate] ?? null;
  const listId = patch.list_id ?? task.list_id;
  await tx(via, async (sql) => {
    if (patch.after_id !== undefined) {
      values.position = await positionAfter(sql, { id: task.id, list_id: listId, parent_id: task.parent_id }, patch.after_id);
    } else if (listId !== task.list_id && patch.position === undefined) {
      const [end] = await sql<{ position: number }[]>`
        select coalesce(max(position) + 1, 0) as position from tasks where list_id = ${listId} and deleted_at is null`;
      values.position = end.position; // a moved task goes to the end of its new list
    }
    await sql`update tasks set ${sql(values)} where id = ${task.id}`;
    if (values.list_id) {
      await sql`update tasks set list_id = ${values.list_id as string}, updated_by = ${actor.id} where parent_id = ${task.id}`;
    }
  });
  return getTask(task.id);
}

/** The position that puts a task right after a sibling (or first, for null). Spreads the siblings out if they are too close. */
async function positionAfter(
  sql: TransactionSql,
  task: Pick<Task, "id" | "list_id" | "parent_id">,
  afterId: string | null,
): Promise<number> {
  const siblings = await sql<{ id: string; position: number }[]>`
    select id, position from tasks
    where list_id = ${task.list_id} and parent_id is not distinct from ${task.parent_id} and deleted_at is null and id <> ${task.id}
    order by position, number
    for update`;
  const index = afterId === null ? -1 : siblings.findIndex((s) => s.id === afterId);
  if (afterId !== null && index === -1) throw new ValidationError("after_id must be another task in the same list, at the same level");
  const prev = siblings[index];
  const next = siblings[index + 1];
  if (!prev) return next ? next.position - 1 : 0;
  if (!next) return prev.position + 1;
  const middle = (prev.position + next.position) / 2;
  if (prev.position < middle && middle < next.position) return middle;
  await sql`
    update tasks t set position = s.i
    from (select id, row_number() over (order by position, number) as i from tasks where id in ${sql(siblings.map((s) => s.id))}) s
    where t.id = s.id`;
  return index + 1.5; // row numbers start at 1
}

export async function deleteTask(actor: Actor, ref: string, via: Via) {
  const task = await getTask(ref);
  await tx(via, async (sql) => {
    await sql`update tasks set deleted_at = now(), updated_by = ${actor.id} where id = ${task.id} or parent_id = ${task.id}`;
  });
}

export async function todayView(today: string) {
  const [overdue, dueToday, doing, waiting] = await Promise.all([
    listTasks({ statuses: ["todo", "doing", "waiting"], dueOnOrBefore: shiftDate(today, -1) }),
    listTasks({ statuses: ["todo", "doing", "waiting"], dueOnOrBefore: today }).then((ts) => ts.filter((t) => t.due_date === today)),
    listTasks({ statuses: ["doing"] }),
    listTasks({ statuses: ["waiting"] }),
  ]);
  const shown = new Set([...overdue, ...dueToday].map((t) => t.id));
  return {
    overdue,
    dueToday,
    doing: doing.filter((t) => !shown.has(t.id)),
    waiting: waiting.filter((t) => !shown.has(t.id)),
  };
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

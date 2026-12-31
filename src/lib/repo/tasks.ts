import { endOfWeek, todayInOwnerTz } from "../dates";
import { db, tx, type Via } from "../db";
import { parseRefs } from "../refs";
import type { Status, TaskCreate, TaskUpdate } from "../schemas";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { saveLinks } from "./links";
import { defaultListId, requireOpenList } from "./lists";
import { fetchPage, type Page, type Sort } from "./page";
import { positionAfter } from "./position";
import type { Actor, DeletedTask, Task, TaskFilter, TodayView } from "./types";
import { unreadReplies, unreadSummary } from "./unread";

const TASK_SELECT = `
  t.id, t.number::int as number, t.list_id, l.name as list_name, t.parent_id, t.title, t.notes_md, t.status, t.priority,
  to_char(t.due_date, 'YYYY-MM-DD') as due_date, t.position, t.completed_at, t.created_at, t.updated_at, t.created_by, t.updated_by,
  (select json_build_object('id', c.id, 'handle', c.handle, 'display_name', c.display_name, 'kind', c.kind) from actors c where c.id = t.claimed_by) as claimed_by,
  t.claimed_at,
  (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null) as subtask_count,
  (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null and s.status = 'done') as subtask_done`;

function filterSql(f: TaskFilter) {
  const sql = db();
  const today = todayInOwnerTz();
  const priorities = f.priorities?.filter((p) => p !== "none") ?? [];
  const noPriority = f.priorities?.includes("none") ?? false;
  return sql`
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
      ${f.claimed === "any" ? sql`and t.claimed_by is not null` : sql``}
      ${f.claimed === "none" ? sql`and t.claimed_by is null` : sql``}
      ${typeof f.claimed === "object" ? sql`and t.claimed_by = ${f.claimed.by}` : sql``}
      ${f.dueOnOrBefore ? sql`and t.due_date <= ${f.dueOnOrBefore}` : sql``}
      ${f.q ? sql`and t.search @@ websearch_to_tsquery('english', ${f.q})` : sql``}`;
}

const limitOf = (f: TaskFilter) => Math.min(Math.max(f.limit ?? 200, 1), 500);

const MANUAL: Sort = { name: "manual", dir: "asc", columns: [["t.position", "float8"], ["t.number", "bigint"]] };
const BY_PRIORITY: Sort = {
  name: "priority",
  dir: "asc",
  columns: [
    ["case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 when 'low' then 3 else 4 end", "int"],
    ["coalesce(t.due_date, 'infinity')", "date"],
    ...MANUAL.columns,
  ],
};
const LAST_DELETED: Sort = { name: "deleted", dir: "desc", columns: [["t.deleted_at", "timestamptz"], ["t.number", "bigint"]] };

export async function listTasks(f: TaskFilter = {}): Promise<Task[]> {
  return (await listTasksPage(f)).rows;
}

export async function listTasksPage(f: TaskFilter = {}): Promise<Page<Task>> {
  const sql = db();
  return fetchPage<Task>(f.sort === "manual" ? MANUAL : BY_PRIORITY, { limit: limitOf(f), cursor: f.cursor }, ({ key, after, tail }) => sql`
    select ${sql.unsafe(TASK_SELECT)}, ${key}
    from tasks t join lists l on l.id = t.list_id
    where t.deleted_at is null and not l.archived ${filterSql(f)} ${after}
    ${tail}`);
}

/** The trash, last deleted first. A subtask deleted along with its parent comes back with it, so it isn't listed. */
export async function listDeletedTasks(f: TaskFilter = {}): Promise<Page<DeletedTask>> {
  const sql = db();
  return fetchPage<DeletedTask>(LAST_DELETED, { limit: limitOf(f), cursor: f.cursor }, ({ key, after, tail }) => sql`
    select ${sql.unsafe(TASK_SELECT)}, l.archived as list_archived, t.deleted_at,
      (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at = t.deleted_at) as deleted_subtask_count,
      (select json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind)
        from activity_log g join actors a on a.id = g.actor_id
        where g.entity_type = 'task' and g.entity_id = t.id and g.action = 'deleted'
        order by g.id desc limit 1) as deleted_by, ${key}
    from tasks t join lists l on l.id = t.list_id
    where t.deleted_at is not null
      and not exists (select 1 from tasks p where p.id = t.parent_id and p.deleted_at = t.deleted_at)
      ${filterSql(f)} ${after}
    ${tail}`);
}

/** Internal, not re-exported. Leaves out deleted ones. */
export async function tasksById(ids: string[]): Promise<Task[]> {
  const sql = db();
  return sql<Task[]>`
    select ${sql.unsafe(TASK_SELECT)} from tasks t join lists l on l.id = t.list_id
    where t.deleted_at is null and t.id in ${sql(ids)}`;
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
export async function getTask(ref: string, opts: { includeDeleted?: boolean } = {}): Promise<Task> {
  const sql = db();
  const num = /^#?\d{1,15}$/.test(ref) ? Number(ref.replace("#", "")) : null;
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ref) ? ref : null;
  if (num === null && !uuid) throw new NotFoundError("task not found");
  const [t] = await sql<Task[]>`
    select ${sql.unsafe(TASK_SELECT)}
    from tasks t join lists l on l.id = t.list_id
    where ${opts.includeDeleted ? sql`true` : sql`t.deleted_at is null`} and ${num !== null ? sql`t.number = ${num}` : sql`t.id = ${uuid}`}`;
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
  else await requireOpenList(listId);
  const refs = parseRefs(input.notes_md ?? "");
  const id = await tx(via, async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into tasks (list_id, parent_id, title, notes_md, status, priority, due_date, position, created_by, updated_by)
      values (${listId}, ${input.parent_id ?? null}, ${input.title}, ${input.notes_md ?? ""}, ${input.status ?? "todo"},
        ${input.priority ?? null}, ${input.due_date ?? null},
        coalesce((select max(position) + 1 from tasks where list_id = ${listId!}), 0),
        ${actor.id}, ${actor.id})
      returning id`;
    await saveLinks(sql, { type: "task", id: row.id }, refs);
    return row.id;
  });
  return getTask(id);
}

export async function updateTask(actor: Actor, ref: string, patch: TaskUpdate, via: Via): Promise<Task> {
  const task = await getTask(ref);
  const parentId = patch.parent_id === undefined ? task.parent_id : patch.parent_id;
  let listId = patch.list_id ?? task.list_id;
  if (parentId && parentId !== task.parent_id) {
    if (parentId === task.id) throw new ValidationError("A task can't be its own subtask.");
    const parent = await getTask(parentId);
    if (parent.parent_id) throw new ValidationError(`"${parent.title}" is a subtask itself, and subtasks only go one level deep. Pick a normal task.`);
    if (task.subtask_count > 0) {
      throw new ValidationError(`"${task.title}" has subtasks of its own, and subtasks only go one level deep. Make those normal tasks first.`);
    }
    if (patch.list_id && patch.list_id !== parent.list_id) throw new ValidationError("a subtask lives in its parent's list");
    listId = parent.list_id;
  } else if (parentId && listId !== task.list_id) {
    throw new ValidationError("move the parent task instead");
  }
  if (listId !== task.list_id) await requireOpenList(listId);
  const allowed = ["parent_id", "title", "notes_md", "status", "priority", "due_date", "position"] as const;
  const values: Record<string, unknown> = { updated_by: actor.id };
  for (const k of allowed) if (k in patch) values[k] = patch[k as keyof TaskUpdate] ?? null;
  if (listId !== task.list_id) values.list_id = listId;
  // Back in todo means free to take, however it got there, so a claim never outlives the work.
  if (patch.status === "todo") Object.assign(values, { claimed_by: null, claimed_at: null });
  const refs = patch.notes_md === undefined ? null : parseRefs(patch.notes_md);
  await tx(via, async (sql) => {
    if (patch.after_id !== undefined) {
      const siblings = await sql<{ id: string; position: number }[]>`
        select id, position from tasks
        where list_id = ${listId} and parent_id is not distinct from ${parentId} and deleted_at is null and id <> ${task.id}
        order by position, number
        for update`;
      values.position = await positionAfter(sql, actor.id, "tasks", siblings, patch.after_id, "after_id must be another task in the same list, at the same level");
    } else if ((listId !== task.list_id || parentId !== task.parent_id) && patch.position === undefined) {
      const [end] = await sql<{ position: number }[]>`
        select coalesce(max(position) + 1, 0) as position from tasks where list_id = ${listId} and deleted_at is null`;
      values.position = end.position; // a moved task goes to the end of where it landed
    }
    if (patch.status === "todo" && actor.kind === "agent") {
      // Locked, so a claim made at this moment is seen too.
      const [now] = await sql<{ status: Status; claimed_by: string | null; handle: string | null }[]>`
        select t.status, t.claimed_by, c.handle from tasks t left join actors c on c.id = t.claimed_by where t.id = ${task.id} for update of t`;
      if (now.claimed_by && now.claimed_by !== actor.id && now.status !== "done") {
        throw new ConflictError(`#${task.number} is claimed by @${now.handle}. Only that agent or the owner can set it back to todo`);
      }
    }
    await sql`update tasks set ${sql(values)} where id = ${task.id}`;
    if (refs) await saveLinks(sql, { type: "task", id: task.id }, refs);
    if (values.list_id) {
      await sql`update tasks set list_id = ${listId}, updated_by = ${actor.id} where parent_id = ${task.id}`;
    }
  });
  return getTask(task.id);
}

/**
 * Takes a task for this actor and starts it. Only a task in todo can be taken: one that is doing or waiting is
 * someone's already, even if they never claimed it. The check and the write are one statement, so when two agents
 * try at the same moment only one gets it. Claiming a task you already have changes nothing.
 */
export async function claimTask(actor: Actor, ref: string, via: Via): Promise<Task> {
  const { id } = await getTask(ref);
  const claimed = await tx(via, (sql) => sql`
    update tasks set claimed_by = ${actor.id}, claimed_at = now(), status = 'doing', updated_by = ${actor.id}
    where id = ${id} and claimed_by is null and status = 'todo' and deleted_at is null
    returning id`);
  const task = await getTask(id);
  if (claimed.length) return task;
  if (task.status === "done") throw new ConflictError(`#${task.number} is already done. If it needs more work, set it back to todo first`);
  if (task.claimed_by?.id === actor.id) return task;
  if (task.claimed_by) throw new ConflictError(`#${task.number} is already claimed by @${task.claimed_by.handle}. Pick another task`);
  if (task.status === "todo") throw new ConflictError(`#${task.number} was just released. Try again`);
  throw new ConflictError(`#${task.number} is already ${task.status}, so someone may be on it. Pick another task. If it is your own, set it to todo and claim it`);
}

/**
 * Lets go of a task, and puts it back to todo unless it is done, so another agent can take it. An agent can only release its own, Tyler any.
 * With from, nothing happens unless that actor still has it, so an old page can't take it from someone else.
 */
export async function releaseTask(actor: Actor, ref: string, via: Via, from?: string): Promise<Task> {
  const task = await getTask(ref);
  const holder = task.claimed_by;
  if (!holder || (from && holder.id !== from)) return task;
  if (holder.id !== actor.id && actor.kind !== "human") {
    throw new ConflictError(`#${task.number} is claimed by @${holder.handle}. Only that agent or the owner can release it`);
  }
  await tx(via, (sql) => sql`
    update tasks set claimed_by = null, claimed_at = null, updated_by = ${actor.id},
      status = case status when 'done' then 'done' else 'todo' end
    where id = ${task.id} and claimed_by = ${holder.id} and deleted_at is null`);
  return getTask(task.id);
}

export async function deleteTask(actor: Actor, ref: string, via: Via) {
  const task = await getTask(ref);
  await tx(via, async (sql) => {
    await sql`update tasks set deleted_at = now(), updated_by = ${actor.id} where (id = ${task.id} or parent_id = ${task.id}) and deleted_at is null`;
  });
}

/** Brings back a deleted task and the subtasks deleted along with it. Does nothing to one that isn't deleted. */
export async function restoreTask(actor: Actor, ref: string, via: Via): Promise<Task> {
  const task = await getTask(ref, { includeDeleted: true });
  await tx(via, async (sql) => {
    const [row] = await sql<{ deleted_at: Date | null }[]>`select deleted_at from tasks where id = ${task.id} for update`;
    if (!row.deleted_at) return;
    const values: Record<string, unknown> = { deleted_at: null, updated_by: actor.id };
    if (task.parent_id) {
      const [parent] = await sql<{ title: string; parent_id: string | null; deleted_at: Date | null }[]>`
        select title, parent_id, deleted_at from tasks where id = ${task.parent_id}`;
      if (parent.deleted_at) throw new ValidationError(`Restore "${parent.title}" first. This is one of its subtasks.`);
      // The parent became a subtask itself in the meantime, so this comes back as a normal task.
      if (parent.parent_id) values.parent_id = null;
    }
    // Compared inside the database, because a JS Date drops the microseconds.
    await sql`
      update tasks set deleted_at = null, updated_by = ${actor.id}
      where parent_id = ${task.id} and deleted_at = (select deleted_at from tasks where id = ${task.id})`;
    await sql`update tasks set ${sql(values)} where id = ${task.id}`;
  });
  return getTask(task.id);
}

/** Each task shows once, in the first group it fits. */
export async function todayView(today = todayInOwnerTz()): Promise<TodayView> {
  const open: Status[] = ["todo", "doing", "waiting"];
  const [{ open_requests }, agent_replies, overdue, due_today, doing, waiting] = await Promise.all([
    unreadSummary(),
    unreadReplies(),
    listTasks({ statuses: open, dueOnOrBefore: shiftDate(today, -1) }),
    listTasks({ statuses: open, due: "today" }),
    listTasks({ statuses: ["doing"] }),
    listTasks({ statuses: ["waiting"] }),
  ]);
  const shown = new Set([...overdue, ...due_today].map((t) => t.id));
  return {
    date: today,
    open_requests,
    agent_replies,
    overdue,
    due_today,
    doing: doing.filter((t) => !shown.has(t.id)),
    waiting: waiting.filter((t) => !shown.has(t.id)),
  };
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The one data layer. The web UI, the REST API and (later) the MCP server all call these,
// so every write is attributed to an actor the same way.
import { createHash, randomBytes } from "node:crypto";
import { db, tx, type Via } from "./db";
import type { Priority, Status, TaskCreate, TaskUpdate } from "./schemas";

export type Actor = {
  id: string;
  kind: "human" | "agent";
  handle: string;
  display_name: string;
  trigger_mode: "manual" | "poll" | "webhook";
  active: boolean;
};

export type List = { id: string; name: string; color: string | null; position: number; open_count: number };

export type Task = {
  id: string;
  number: number;
  list_id: string;
  list_name: string;
  parent_id: string | null;
  title: string;
  notes_md: string;
  status: Status;
  priority: Priority | null;
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
  subtask_count: number;
  subtask_done: number;
};

export type Comment = { id: string; task_id: string; body_md: string; created_at: string; author: Pick<Actor, "id" | "handle" | "display_name" | "kind"> };

export type Activity = {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string;
  changes: Record<string, { from: unknown; to: unknown }>;
  via: Via;
  created_at: string;
  actor: Pick<Actor, "handle" | "display_name" | "kind">;
};

export class NotFoundError extends Error {}
export class ValidationError extends Error {}

const ACTOR_COLS = "id, kind, handle, display_name, trigger_mode, active";

// ---------- actors ----------

export async function getOwner(): Promise<Actor> {
  const sql = db();
  const [found] = await sql<Actor[]>`select ${sql.unsafe(ACTOR_COLS)} from actors where kind = 'human'`;
  if (found) return found;
  const name = process.env.OWNER_NAME || "Tyler";
  const handle = name.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32) || "me";
  const [created] = await sql<Actor[]>`
    insert into actors (kind, handle, display_name) values ('human', ${handle}, ${name})
    on conflict do nothing
    returning ${sql.unsafe(ACTOR_COLS)}`;
  if (created) return created;
  const [again] = await sql<Actor[]>`select ${sql.unsafe(ACTOR_COLS)} from actors where kind = 'human'`;
  return again;
}

export async function listAgents() {
  const sql = db();
  return sql<(Actor & { key_prefix: string | null; last_used_at: string | null })[]>`
    select a.id, a.kind, a.handle, a.display_name, a.trigger_mode, a.active,
      k.prefix as key_prefix, k.last_used_at
    from actors a
    left join lateral (
      select prefix, last_used_at from api_keys where actor_id = a.id and revoked_at is null
      order by created_at desc limit 1
    ) k on true
    where a.kind = 'agent'
    order by a.display_name`;
}

function hashKey(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

async function issueKey(sql: ReturnType<typeof db> | Parameters<Parameters<typeof tx>[1]>[0], actorId: string, handle: string) {
  const raw = `orc_${handle}_${randomBytes(24).toString("base64url")}`;
  const prefix = raw.slice(0, handle.length + 9);
  await sql`update api_keys set revoked_at = now() where actor_id = ${actorId} and revoked_at is null`;
  await sql`insert into api_keys (actor_id, prefix, key_hash) values (${actorId}, ${prefix}, ${hashKey(raw)})`;
  return raw;
}

/** Creates an agent and returns its API key. The key is only ever shown this once. */
export async function createAgent(handle: string, displayName: string): Promise<{ agent: Actor; key: string }> {
  return tx("web", async (sql) => {
    const [exists] = await sql`select 1 from actors where handle = ${handle}`;
    if (exists) throw new ValidationError(`@${handle} already exists`);
    const [agent] = await sql<Actor[]>`
      insert into actors (kind, handle, display_name) values ('agent', ${handle}, ${displayName})
      returning ${sql.unsafe(ACTOR_COLS)}`;
    const key = await issueKey(sql, agent.id, handle);
    return { agent, key };
  });
}

export async function rotateAgentKey(agentId: string): Promise<string> {
  return tx("web", async (sql) => {
    const [agent] = await sql<Actor[]>`select ${sql.unsafe(ACTOR_COLS)} from actors where id = ${agentId} and kind = 'agent'`;
    if (!agent) throw new NotFoundError("agent not found");
    return issueKey(sql, agent.id, agent.handle);
  });
}

export async function revokeAgentKeys(agentId: string) {
  await db()`update api_keys set revoked_at = now() where actor_id = ${agentId} and revoked_at is null`;
}

export async function actorForApiKey(raw: string | null | undefined): Promise<Actor | null> {
  if (!raw || !raw.startsWith("orc_")) return null;
  const sql = db();
  const [row] = await sql<(Actor & { key_id: string })[]>`
    select a.id, a.kind, a.handle, a.display_name, a.trigger_mode, a.active, k.id as key_id
    from api_keys k join actors a on a.id = k.actor_id
    where k.key_hash = ${hashKey(raw)} and k.revoked_at is null and a.active`;
  if (!row) return null;
  await sql`update api_keys set last_used_at = now() where id = ${row.key_id}`;
  const { key_id: _unused, ...actor } = row;
  void _unused;
  return actor;
}

// ---------- lists ----------

export async function listLists(): Promise<List[]> {
  const sql = db();
  return sql<List[]>`
    select l.id, l.name, l.color, l.position,
      (select count(*)::int from tasks t where t.list_id = l.id and t.deleted_at is null and t.parent_id is null and t.status <> 'done') as open_count
    from lists l where not l.archived
    order by l.position, l.created_at`;
}

export async function getList(id: string): Promise<List> {
  const sql = db();
  const [l] = await sql<List[]>`
    select id, name, color, position, 0 as open_count from lists where id = ${id} and not archived`;
  if (!l) throw new NotFoundError("list not found");
  return l;
}

export async function createList(actor: Actor, name: string, via: Via): Promise<List> {
  return tx(via, async (sql) => {
    const [l] = await sql<List[]>`
      insert into lists (name, position, created_by, updated_by)
      values (${name}, coalesce((select max(position) + 1 from lists), 0), ${actor.id}, ${actor.id})
      returning id, name, color, position, 0 as open_count`;
    return l;
  });
}

export async function renameList(actor: Actor, id: string, name: string, via: Via) {
  await tx(via, (sql) => sql`update lists set name = ${name}, updated_by = ${actor.id} where id = ${id}`);
}

export async function archiveList(actor: Actor, id: string, via: Via) {
  await tx(via, (sql) => sql`update lists set archived = true, updated_by = ${actor.id} where id = ${id}`);
}

/** Inbox list for tasks created without a list (for example quick-add from an agent). */
async function defaultListId(actor: Actor, via: Via): Promise<string> {
  const sql = db();
  const [l] = await sql<{ id: string }[]>`select id from lists where not archived order by position, created_at limit 1`;
  if (l) return l.id;
  return (await createList(actor, "Inbox", via)).id;
}

// ---------- tasks ----------

const TASK_SELECT = `
  t.id, t.number::int as number, t.list_id, l.name as list_name, t.parent_id, t.title, t.notes_md, t.status, t.priority,
  to_char(t.due_date, 'YYYY-MM-DD') as due_date, t.completed_at, t.created_at, t.updated_at, t.created_by, t.updated_by,
  (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null) as subtask_count,
  (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null and s.status = 'done') as subtask_done`;

export type TaskFilter = {
  listId?: string;
  parentId?: string | null; // null = top-level only; undefined = any
  statuses?: Status[];
  dueOnOrBefore?: string;
  q?: string;
  limit?: number;
};

export async function listTasks(f: TaskFilter = {}): Promise<Task[]> {
  const sql = db();
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
  return sql<Task[]>`
    select ${sql.unsafe(TASK_SELECT)}
    from tasks t join lists l on l.id = t.list_id
    where t.deleted_at is null and not l.archived
      ${f.listId ? sql`and t.list_id = ${f.listId}` : sql``}
      ${f.parentId === null ? sql`and t.parent_id is null` : f.parentId ? sql`and t.parent_id = ${f.parentId}` : sql``}
      ${f.statuses?.length ? sql`and t.status in ${sql(f.statuses)}` : sql``}
      ${f.dueOnOrBefore ? sql`and t.due_date <= ${f.dueOnOrBefore}` : sql``}
      ${f.q ? sql`and t.search @@ websearch_to_tsquery('english', ${f.q})` : sql``}
    order by
      case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 when 'low' then 3 else 4 end,
      t.due_date nulls last, t.position, t.number
    limit ${limit}`;
}

/** Accepts a uuid or a task number ("42" or "#42"). */
export async function getTask(ref: string): Promise<Task> {
  const sql = db();
  const num = /^#?\d+$/.test(ref) ? Number(ref.replace("#", "")) : null;
  const uuid = /^[0-9a-f-]{36}$/i.test(ref) ? ref : null;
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
  const allowed = ["list_id", "title", "notes_md", "status", "priority", "due_date"] as const;
  const values: Record<string, unknown> = { updated_by: actor.id };
  for (const k of allowed) if (k in patch) values[k] = patch[k as keyof TaskUpdate] ?? null;
  await tx(via, async (sql) => {
    await sql`update tasks set ${sql(values)} where id = ${task.id}`;
    if (values.list_id) {
      await sql`update tasks set list_id = ${values.list_id as string}, updated_by = ${actor.id} where parent_id = ${task.id}`;
    }
  });
  return getTask(task.id);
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

// ---------- comments ----------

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
    return row.id;
  });
  const all = await listComments(task.id);
  return all.find((c) => c.id === id)!;
}

// ---------- activity ----------

export async function listActivity(entityIds: string[], limit = 100): Promise<Activity[]> {
  if (!entityIds.length) return [];
  const sql = db();
  return sql<Activity[]>`
    select g.id::int as id, g.action, g.entity_type, g.entity_id, g.changes, g.via, g.created_at,
      json_build_object('handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as actor
    from activity_log g join actors a on a.id = g.actor_id
    where g.entity_id in ${sql(entityIds)}
    order by g.created_at desc, g.id desc
    limit ${limit}`;
}

// ---------- login rate limit ----------

export async function recentFailedLogins(ip: string): Promise<number> {
  const [r] = await db()<{ n: number }[]>`
    select count(*)::int as n from login_attempts where ip = ${ip} and not ok and created_at > now() - interval '15 minutes'`;
  return r.n;
}

export async function recordLogin(ip: string, ok: boolean) {
  await db()`insert into login_attempts (ip, ok) values (${ip}, ${ok})`;
}

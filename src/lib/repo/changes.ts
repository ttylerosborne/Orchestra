// What changed since a cursor, for clients that keep their own copy. Built on activity_log, which the
// database writes for every change, so nothing can be saved without showing up here.
import { db, lockOutWriters } from "../db";
import { CHANGE_TYPES, type ChangesQuery, type ChangeType } from "../schemas";
import { commentsById } from "./comments";
import { docsById } from "./docs";
import { filesById } from "./files";
import { listsById } from "./lists";
import { messagesById } from "./messages";
import { requestsById } from "./requests";
import { tasksById } from "./tasks";
import type { ActorRef, Change, ChangeItems } from "./types";

const omit = <T extends object, K extends keyof T>(row: T, ...keys: K[]): Omit<T, K> =>
  Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k as K))) as Omit<T, K>;

// Each returns the rows that still exist, so one that is missing was deleted. Counts, list names and the title a question is about are
// left out: they go stale when something else changes, and a client that holds the lists and tasks has them already.
const LOAD: { [T in ChangeType]: (ids: string[]) => Promise<ChangeItems[T][]> } = {
  list: async (ids) => (await listsById(ids)).map((l) => omit(l, "open_count")),
  task: async (ids) => (await tasksById(ids)).map((t) => omit(t, "list_name", "subtask_count", "subtask_done")),
  comment: commentsById,
  attachment: filesById,
  doc: async (ids) => (await docsById(ids)).map((d) => omit(d, "list_name")),
  message: async (ids) => [...(await messagesById(ids)).values()],
  request: async (ids) => (await requestsById(ids)).map((r) => ({ ...r, about: omit(r.about, "title", "deleted") })),
};

type Row = { log_id: number; type: ChangeType; id: string; is_new: boolean; via: Change["via"]; changed_at: string; actor: ActorRef };

export async function listChanges(q: ChangesQuery): Promise<{ changes: Change[]; cursor: string; has_more: boolean }> {
  const sql = db();
  // Log ids are handed out before a transaction commits. Without waiting for the ones in progress,
  // a slow one could land behind a cursor that has already moved past it, and never be seen.
  const newest = await sql.begin(async (t) => {
    await lockOutWriters(t);
    const [row] = await t<{ id: number }[]>`select coalesce(max(id), 0)::float8 as id from activity_log`;
    return row.id;
  });
  if (q.since === "latest") return { changes: [], cursor: String(newest), has_more: false };

  // A mention is part of the message it's in, so a change to one counts as a change to that message.
  // Always a list of types: history also has rows that are only for the owner, about agent keys.
  const wanted: readonly string[] = q.types ?? CHANGE_TYPES;
  const types = wanted.includes("message") ? [...wanted, "mention"] : [...wanted];
  const rows = await sql<Row[]>`
    select g.id::float8 as log_id, g.action = 'created' and g.entity_type <> 'mention' as is_new, g.via, g.created_at as changed_at,
      case g.entity_type when 'mention' then 'message' else g.entity_type end as type,
      case g.entity_type when 'mention' then (select n.message_id from mentions n where n.id = g.entity_id) else g.entity_id end as id,
      json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as actor
    from activity_log g join actors a on a.id = g.actor_id
    where g.id > ${q.since ?? 0} and g.id <= ${newest} and g.entity_type in ${sql(types)}
    order by g.id
    limit ${q.limit + 1}`;
  const has_more = rows.length > q.limit;
  const page = rows.slice(0, q.limit);

  // Items come back as they are now, so one entry each is enough: the latest, in the order they last changed.
  const latest = new Map<string, Row>();
  const created = new Set<string>();
  for (const row of page) {
    if (row.is_new) created.add(row.id);
    latest.delete(row.id);
    latest.set(row.id, row);
  }
  const items = new Map<string, ChangeItems[ChangeType]>();
  const idsByType = Map.groupBy(latest.values(), (r) => r.type);
  await Promise.all(
    [...idsByType].map(async ([type, group]) => {
      for (const item of await LOAD[type](group.map((r) => r.id))) items.set(item.id, item);
    }),
  );
  const changes = [...latest.values()].map(({ type, id, via, changed_at, actor }) => {
    const item = items.get(id) ?? null;
    const action = !item ? "deleted" : created.has(id) ? "created" : "updated";
    return { type, id, action, item, via, changed_at, actor } as Change;
  });
  return { changes, cursor: String(has_more ? page[page.length - 1].log_id : newest), has_more };
}

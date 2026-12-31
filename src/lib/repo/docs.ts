import { db, tx, type Via } from "../db";
import { parseRefs } from "../refs";
import type { DocBody, DocCreate, DocUpdate, DocUpsert } from "../schemas";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { checkMayDelete, checkMayEdit, checkMayTitle } from "./guide";
import { saveLinks } from "./links";
import { requireOpenList } from "./lists";
import { fetchPage, type Page, type Sort } from "./page";
import type { Actor, Doc, DocFilter, DocHistoryEntry, DocSummary, DocVersion } from "./types";

const DOC_SUMMARY = `
  d.id, d.number::int as number, d.title, d.list_id, l.name as list_name, length(d.body_md) as body_length, md5(d.body_md) as body_hash,
  d.created_at, d.updated_at, d.deleted_at, d.created_by, d.updated_by,
  json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as updated_by_actor`;

const LAST_CHANGED: Sort = { name: "changed", dir: "desc", columns: [["d.updated_at", "timestamptz"], ["d.number", "bigint"]] };

export async function listDocs(f: DocFilter = {}): Promise<DocSummary[]> {
  return (await listDocsPage(f)).rows;
}

/** Most recently changed first. Leaves out the bodies, because a list of long docs gets big. */
export async function listDocsPage(f: DocFilter = {}): Promise<Page<DocSummary>> {
  const sql = db();
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
  return fetchPage<DocSummary>(LAST_CHANGED, { limit, cursor: f.cursor }, ({ key, after, tail }) => sql`
    select ${sql.unsafe(DOC_SUMMARY)}, ${key}
    from docs d join actors a on a.id = d.updated_by left join lists l on l.id = d.list_id
    where ${f.deleted ? sql`d.deleted_at is not null` : sql`d.deleted_at is null`}
      ${f.listId ? sql`and d.list_id = ${f.listId}` : sql``}
      ${f.title ? sql`and lower(d.title) = lower(${f.title})` : sql``}
      ${f.q ? sql`and d.search @@ websearch_to_tsquery('english', ${f.q})` : sql``}
      ${after}
    ${tail}`);
}

/** Internal, not re-exported. Leaves out deleted ones, and the bodies, because a page of long docs gets big. */
export async function docsById(ids: string[]): Promise<DocSummary[]> {
  const sql = db();
  return sql<DocSummary[]>`
    select ${sql.unsafe(DOC_SUMMARY)}
    from docs d join actors a on a.id = d.updated_by left join lists l on l.id = d.list_id
    where d.deleted_at is null and d.id in ${sql(ids)}`;
}

/** Matched on part of the title or the start of the number, for a picker. */
export async function suggestDocs(q: string, limit = 8): Promise<Pick<Doc, "id" | "number" | "title">[]> {
  const like = q.replace(/[\\%_]/g, "\\$&");
  return db()<Pick<Doc, "id" | "number" | "title">[]>`
    select id, number::int as number, title from docs
    where deleted_at is null and (title ilike ${`%${like}%`} or number::text like ${`${like}%`})
    order by number::text = ${q} desc, updated_at desc
    limit ${limit}`;
}

/** Accepts a uuid or a doc number ("7" or "#7"). Doc numbers are separate from task numbers. */
export async function getDoc(ref: string, opts: { includeDeleted?: boolean } = {}): Promise<Doc> {
  const sql = db();
  const num = /^#?\d{1,15}$/.test(ref) ? Number(ref.replace("#", "")) : null;
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ref) ? ref : null;
  if (num === null && !uuid) throw new NotFoundError("doc not found");
  const [d] = await sql<Doc[]>`
    select ${sql.unsafe(DOC_SUMMARY)}, d.body_md
    from docs d join actors a on a.id = d.updated_by left join lists l on l.id = d.list_id
    where ${num !== null ? sql`d.number = ${num}` : sql`d.id = ${uuid}`}
      ${opts.includeDeleted ? sql`` : sql`and d.deleted_at is null`}`;
  if (!d) throw new NotFoundError("doc not found");
  return d;
}

export async function createDoc(actor: Actor, input: DocCreate, via: Via): Promise<Doc> {
  await checkMayTitle(actor, input.title);
  if (input.list_id) await requireOpenList(input.list_id);
  const refs = parseRefs(input.body_md ?? "");
  const id = await tx(via, async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into docs (title, body_md, list_id, created_by, updated_by)
      values (${input.title}, ${input.body_md ?? ""}, ${input.list_id ?? null}, ${actor.id}, ${actor.id})
      returning id`;
    await saveLinks(sql, { type: "doc", id: row.id }, refs);
    return row.id;
  });
  return getDoc(id);
}

export async function updateDoc(actor: Actor, ref: string, patch: DocUpdate, via: Via): Promise<Doc> {
  const doc = await getDoc(ref);
  await checkMayEdit(actor, doc.id);
  if (patch.title !== undefined) await checkMayTitle(actor, patch.title);
  if (patch.list_id && patch.list_id !== doc.list_id) await requireOpenList(patch.list_id);
  const values: Record<string, unknown> = { updated_by: actor.id };
  for (const k of ["title", "body_md", "list_id"] as const) if (patch[k] !== undefined) values[k] = patch[k];
  const refs = patch.body_md === undefined ? null : parseRefs(patch.body_md);
  await tx(via, async (sql) => {
    const { count } = await sql`update docs set ${sql(values)} where id = ${doc.id} and deleted_at is null`;
    if (count && refs) await saveLinks(sql, { type: "doc", id: doc.id }, refs);
  });
  return getDoc(doc.id);
}

/**
 * Saves the body for an editor that saves as you type.
 * - base_hash is the body_hash the editor started from. If the body has changed since, nothing is saved.
 * - edit_id comes from the previous save. Passing it folds this save into that history entry, so one sitting
 *   is one entry that goes from the text before it to the text after it. It is ignored once anything else has
 *   happened to the doc.
 */
export async function saveDocBody(actor: Actor, ref: string, input: DocBody, via: Via): Promise<{ doc: Doc; edit_id: number | null }> {
  const { id } = await getDoc(ref);
  await checkMayEdit(actor, id);
  const refs = parseRefs(input.body_md);
  const edit_id = await tx(via, async (sql) => {
    const [now] = await sql<{ hash: string; same: boolean }[]>`
      select md5(body_md) as hash, body_md = ${input.body_md} as same from docs where id = ${id} and deleted_at is null for update`;
    if (!now) throw new NotFoundError("doc not found");
    if (now.same) return input.edit_id ?? null;
    if (input.base_hash && input.base_hash !== now.hash) throw new ConflictError("the doc changed since you read it. Read it again, then save");

    const newest = () => sql<{ id: number }[]>`
      select id::int as id from activity_log where entity_type = 'doc' and entity_id = ${id} order by id desc limit 1`;
    const [before] = await newest();
    await sql`update docs set body_md = ${input.body_md}, updated_by = ${actor.id} where id = ${id}`;
    await saveLinks(sql, { type: "doc", id }, refs);
    const [after] = await newest();
    if (!input.edit_id || before.id !== input.edit_id) return after.id;

    // Keep the newer row, so anyone reading history by id still sees the change.
    const [merged] = await sql<{ undone: boolean }[]>`
      update activity_log n set changes = jsonb_set(n.changes, '{body_md,from}', o.changes->'body_md'->'from')
      from activity_log o
      where n.id = ${after.id} and o.id = ${before.id} and o.actor_id = n.actor_id and o.via = n.via and o.device_id is not distinct from n.device_id
        and o.action = 'updated' and o.changes->'body_md' is not null and o.changes - 'body_md' = '{}'::jsonb
      returning n.changes->'body_md'->'from' = n.changes->'body_md'->'to' as undone`;
    if (!merged) return after.id;
    await sql`delete from activity_log where id = ${before.id}`;
    if (!merged.undone) return after.id;
    // Typed something, then took it back out. Nothing to show in history, but a client that read the changes
    // in between has the text that is gone again, so the row stays to tell it.
    await sql`update activity_log set action = 'undone', changes = '{}'::jsonb where id = ${after.id}`;
    return null;
  });
  return { doc: await getDoc(id), edit_id };
}

/** History for the screen, with the doc's files. The bodies stay in the database, because every entry can hold two long ones. */
export async function listDocHistory(docId: string, limit = 50): Promise<DocHistoryEntry[]> {
  return db()<DocHistoryEntry[]>`
    select g.id::int as id, g.action, g.entity_type, g.entity_id, g.changes - 'body_md' as changes, g.via, g.created_at,
      (select name from owner_devices where id = g.device_id) as device,
      g.changes->'body_md' is not null as edited_body,
      json_build_object('handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as actor
    from activity_log g join actors a on a.id = g.actor_id
    -- An array, so that the ids are looked up first and the index on entity_id is used. An "or" read the whole log.
    where g.entity_id = any(array(
        select ${docId}::uuid
        union all select id from attachments where owner_type = 'doc' and owner_id = ${docId}
        union all select id from requests where about_type = 'doc' and about_id = ${docId}))
      and g.action <> 'undone'
    order by g.id desc
    limit ${limit}`;
}

/** The body as it was just before one history entry changed it. */
export async function getDocVersion(docId: string, entryId: number): Promise<DocVersion> {
  const [v] = await db()<DocVersion[]>`
    select g.id::int as entry_id, g.changes->'body_md'->>'from' as body_md, g.created_at as replaced_at,
      json_build_object('handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as replaced_by
    from activity_log g join actors a on a.id = g.actor_id
    where g.id = ${entryId} and g.entity_type = 'doc' and g.entity_id = ${docId} and g.changes->'body_md' is not null`;
  if (!v) throw new NotFoundError("version not found");
  return v;
}

type UpsertMatch = Pick<Doc, "id" | "number" | "body_md" | "list_id">;
export type UpsertPlan = { action: "create" } | { action: "update" | "unchanged"; id: string };

/** Decides what an upsert does, given the live docs that already have that title (ignoring case). */
export function planDocUpsert(matches: UpsertMatch[], input: DocUpsert): UpsertPlan {
  if (!matches.length) return { action: "create" };
  if (matches.length > 1) {
    const numbers = matches.map((m) => `#${m.number}`).join(", ");
    throw new ValidationError(`${matches.length} docs are titled "${input.title}" (${numbers}). Update one by its number instead.`);
  }
  const [m] = matches;
  // Leaving list_id out keeps the doc where it is. Sending null takes it off its list.
  const moves = input.list_id !== undefined && input.list_id !== m.list_id;
  return { action: m.body_md !== input.body_md || moves ? "update" : "unchanged", id: m.id };
}

/** Creates a doc, or overwrites the one with the same title. For agents that keep "memory" docs. */
export async function upsertDoc(actor: Actor, input: DocUpsert, via: Via): Promise<{ doc: Doc; created: boolean }> {
  if (input.list_id) await requireOpenList(input.list_id);
  const refs = parseRefs(input.body_md);
  const { id, created } = await tx(via, async (sql) => {
    // Two agents saving the same new title at once must not make two docs.
    await sql`select pg_advisory_xact_lock(hashtextextended('doc-title:' || lower(${input.title}), 0))`;
    const matches = await sql<UpsertMatch[]>`
      select id, number::int as number, body_md, list_id from docs
      where lower(title) = lower(${input.title}) and deleted_at is null
      order by number
      for update`;
    const plan = planDocUpsert(matches, input);
    if (plan.action === "create") {
      const [row] = await sql<{ id: string }[]>`
        insert into docs (title, body_md, list_id, created_by, updated_by)
        values (${input.title}, ${input.body_md}, ${input.list_id ?? null}, ${actor.id}, ${actor.id})
        returning id`;
      await saveLinks(sql, { type: "doc", id: row.id }, refs);
      return { id: row.id, created: true };
    }
    if (plan.action === "update") {
      await checkMayEdit(actor, plan.id, sql);
      const values: Record<string, unknown> = { body_md: input.body_md, updated_by: actor.id };
      if (input.list_id !== undefined) values.list_id = input.list_id;
      await sql`update docs set ${sql(values)} where id = ${plan.id}`;
      await saveLinks(sql, { type: "doc", id: plan.id }, refs);
    }
    return { id: plan.id, created: false };
  });
  return { doc: await getDoc(id), created };
}

export async function deleteDoc(actor: Actor, ref: string, via: Via) {
  const doc = await getDoc(ref);
  await checkMayDelete(doc.id);
  await tx(via, (sql) => sql`update docs set deleted_at = now(), updated_by = ${actor.id} where id = ${doc.id} and deleted_at is null`);
}

/** Brings a deleted doc back. Does nothing to one that isn't deleted. */
export async function restoreDoc(actor: Actor, ref: string, via: Via): Promise<Doc> {
  const doc = await getDoc(ref, { includeDeleted: true });
  if (doc.deleted_at) await checkMayTitle(actor, doc.title);
  await tx(via, (sql) => sql`update docs set deleted_at = null, updated_by = ${actor.id} where id = ${doc.id} and deleted_at is not null`);
  return getDoc(doc.id);
}

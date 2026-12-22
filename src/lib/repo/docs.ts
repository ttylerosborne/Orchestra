import { db, tx, type Via } from "../db";
import type { DocCreate, DocUpdate, DocUpsert } from "../schemas";
import { NotFoundError, ValidationError } from "./errors";
import { requireOpenList } from "./lists";
import type { Actor, Doc, DocFilter, DocSummary } from "./types";

const DOC_SUMMARY = `
  d.id, d.number::int as number, d.title, d.list_id, l.name as list_name, length(d.body_md) as body_length,
  d.created_at, d.updated_at, d.deleted_at, d.created_by, d.updated_by,
  json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as updated_by_actor`;

/** Most recently changed first. Leaves out the bodies, because a list of long docs gets big. */
export async function listDocs(f: DocFilter = {}): Promise<DocSummary[]> {
  const sql = db();
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
  return sql<DocSummary[]>`
    select ${sql.unsafe(DOC_SUMMARY)}
    from docs d join actors a on a.id = d.updated_by left join lists l on l.id = d.list_id
    where ${f.deleted ? sql`d.deleted_at is not null` : sql`d.deleted_at is null`}
      ${f.listId ? sql`and d.list_id = ${f.listId}` : sql``}
      ${f.title ? sql`and lower(d.title) = lower(${f.title})` : sql``}
      ${f.q ? sql`and d.search @@ websearch_to_tsquery('english', ${f.q})` : sql``}
    order by d.updated_at desc, d.number desc
    limit ${limit}`;
}

/** Internal, not re-exported. Leaves out deleted ones, and the bodies, because a page of long docs gets big. */
export async function docsById(ids: string[]): Promise<DocSummary[]> {
  const sql = db();
  return sql<DocSummary[]>`
    select ${sql.unsafe(DOC_SUMMARY)}
    from docs d join actors a on a.id = d.updated_by left join lists l on l.id = d.list_id
    where d.deleted_at is null and d.id in ${sql(ids)}`;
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
  if (input.list_id) await requireOpenList(input.list_id);
  const id = await tx(via, async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into docs (title, body_md, list_id, created_by, updated_by)
      values (${input.title}, ${input.body_md ?? ""}, ${input.list_id ?? null}, ${actor.id}, ${actor.id})
      returning id`;
    return row.id;
  });
  return getDoc(id);
}

export async function updateDoc(actor: Actor, ref: string, patch: DocUpdate, via: Via): Promise<Doc> {
  const doc = await getDoc(ref);
  if (patch.list_id && patch.list_id !== doc.list_id) await requireOpenList(patch.list_id);
  const values: Record<string, unknown> = { updated_by: actor.id };
  for (const k of ["title", "body_md", "list_id"] as const) if (patch[k] !== undefined) values[k] = patch[k];
  await tx(via, (sql) => sql`update docs set ${sql(values)} where id = ${doc.id} and deleted_at is null`);
  return getDoc(doc.id);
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
      return { id: row.id, created: true };
    }
    if (plan.action === "update") {
      const values: Record<string, unknown> = { body_md: input.body_md, updated_by: actor.id };
      if (input.list_id !== undefined) values.list_id = input.list_id;
      await sql`update docs set ${sql(values)} where id = ${plan.id}`;
    }
    return { id: plan.id, created: false };
  });
  return { doc: await getDoc(id), created };
}

export async function deleteDoc(actor: Actor, ref: string, via: Via) {
  const doc = await getDoc(ref);
  await tx(via, (sql) => sql`update docs set deleted_at = now(), updated_by = ${actor.id} where id = ${doc.id} and deleted_at is null`);
}

/** Brings a deleted doc back. Does nothing to one that isn't deleted. */
export async function restoreDoc(actor: Actor, ref: string, via: Via): Promise<Doc> {
  const doc = await getDoc(ref, { includeDeleted: true });
  await tx(via, (sql) => sql`update docs set deleted_at = null, updated_by = ${actor.id} where id = ${doc.id} and deleted_at is not null`);
  return getDoc(doc.id);
}

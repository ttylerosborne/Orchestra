// Links between tasks and docs, worked out from what the text mentions.
import { db, type tx } from "../db";
import { parseRefs, refKey, type Ref, type RefMap, type RefTarget } from "../refs";
import type { Backlink } from "./types";

type Tx = Parameters<Parameters<typeof tx>[1]>[0];
type Source = { type: "task" | "comment" | "doc" | "message"; id: string };

// When two docs share a title, the older one is meant. A number beats a title that looks like one.
// listBacklinks follows the same two rules from the other side.

/** What the references in these texts point at, for <Markdown refs>. */
export async function resolveRefs(texts: string[]): Promise<RefMap> {
  return findTargets(texts.flatMap(parseRefs));
}

/** The same, for references that were parsed before. */
export async function findTargets(refs: Ref[]): Promise<RefMap> {
  const values = (type: "task" | "doc") => refs.filter((r) => r.type === type).map((r) => r.value);
  const isNumber = (v: string) => /^\d{1,9}$/.test(v); // a longer one can only be a title
  const [taskNumbers, docRefs] = [values("task").map(Number), values("doc")];
  const docNumbers = docRefs.filter(isNumber).map(Number);
  const sql = db();
  const [tasks, titled, numbered] = await Promise.all([
    taskNumbers.length
      ? sql<RefTarget[]>`select 'task' as type, id, number::int as number, title from tasks where number = any(${taskNumbers}::bigint[]) and deleted_at is null`
      : [],
    docRefs.length
      ? sql<RefTarget[]>`
          select 'doc' as type, id, number::int as number, title from docs
          where lower(title) = any(${docRefs}::text[]) and deleted_at is null order by number desc`
      : [],
    docNumbers.length
      ? sql<RefTarget[]>`select 'doc' as type, id, number::int as number, title from docs where number = any(${docNumbers}::bigint[]) and deleted_at is null`
      : [],
  ]);
  const map: RefMap = {};
  for (const t of tasks) map[refKey({ type: "task", value: String(t.number) })] = t;
  for (const d of titled) map[refKey({ type: "doc", value: d.title.toLowerCase() })] = d;
  for (const d of numbered) map[refKey({ type: "doc", value: String(d.number) })] = d;
  return map;
}

/**
 * Call this in the same transaction as every save of text that can mention things, with parseRefs(text).
 * Run parseRefs before the transaction: long text takes a moment, and other writes would wait. Internal to the repo folder.
 */
export async function saveLinks(sql: Tx, from: Source, refs: Ref[]) {
  await sql`delete from links where from_type = ${from.type} and from_id = ${from.id}`;
  if (!refs.length) return;
  await sql`
    insert into links (from_type, from_id, to_type, to_ref)
    select ${from.type}, ${from.id}, r.type, r.value
    from unnest(${refs.map((r) => r.type)}::text[], ${refs.map((r) => r.value)}::text[]) as r(type, value)`;
}

/** The tasks and docs that mention this one, last changed first. A mention in a comment counts for its task. */
export async function listBacklinks(type: "task" | "doc", id: string): Promise<Backlink[]> {
  const sql = db();
  const mentions =
    type === "task"
      ? sql`select k.* from links k join tasks t on k.to_type = 'task' and k.to_ref = t.number::text where t.id = ${id}`
      : sql`
          select k.* from links k join docs d on k.to_type = 'doc' and k.to_ref = d.number::text where d.id = ${id}
          union all
          select k.* from links k join docs d on k.to_type = 'doc' and k.to_ref = lower(d.title)
          where d.id = ${id} and not exists (
            select 1 from docs o where o.id <> d.id and o.deleted_at is null
              and (o.number::text = k.to_ref or (lower(o.title) = k.to_ref and o.number < d.number)))`;
  return sql<Backlink[]>`
    with sources as (
      select distinct case when k.from_type = 'comment' then 'task' else k.from_type end as type, coalesce(c.task_id, k.from_id) as id
      from (${mentions}) k left join comments c on k.from_type = 'comment' and c.id = k.from_id
    )
    select s.type, s.id, coalesce(t.number, d.number)::int as number, coalesce(t.title, d.title) as title
    from sources s
    left join tasks t on s.type = 'task' and t.id = s.id and t.deleted_at is null
    left join docs d on s.type = 'doc' and d.id = s.id and d.deleted_at is null
    where s.id <> ${id} and coalesce(t.id, d.id) is not null
    order by coalesce(t.updated_at, d.updated_at) desc, s.id`;
}

// Links between tasks and docs, worked out from what the text mentions.
import { db, type tx } from "../db";
import { parseRefs, refKey, type Ref, type RefMap, type RefTarget } from "../refs";
import type { Backlink } from "./types";

type Tx = Parameters<Parameters<typeof tx>[1]>[0];
type Source = { type: "task" | "comment" | "doc" | "message"; id: string };

/** With numbersOfDeleted, a number also finds a deleted task or doc. A title never does. */
async function lookUp(sql: ReturnType<typeof db> | Tx, refs: Ref[], { numbersOfDeleted = false } = {}): Promise<RefMap> {
  const taskNumbers = refs.filter((r) => r.type === "task").map((r) => Number(r.value));
  const docRefs = refs.filter((r) => r.type === "doc").map((r) => r.value);
  const docNumbers = docRefs.filter((v) => /^\d+$/.test(v)).map(Number);
  const map: RefMap = {};
  const byNumber = numbersOfDeleted ? sql`` : sql`and deleted_at is null`;
  if (taskNumbers.length) {
    const tasks = await sql<RefTarget[]>`
      select 'task' as type, id, number::int as number, title from tasks where number in ${sql(taskNumbers)} ${byNumber}`;
    for (const t of tasks) map[refKey({ type: "task", value: String(t.number) })] = t;
  }
  if (docRefs.length) {
    // When two docs share a title, the older one wins. A number beats a title that looks like one.
    const titled = await sql<RefTarget[]>`
      select 'doc' as type, id, number::int as number, title from docs
      where deleted_at is null and lower(title) in ${sql(docRefs)} order by number desc`;
    for (const d of titled) map[refKey({ type: "doc", value: d.title.toLowerCase() })] = d;
  }
  if (docNumbers.length) {
    const numbered = await sql<RefTarget[]>`
      select 'doc' as type, id, number::int as number, title from docs where number in ${sql(docNumbers)} ${byNumber}`;
    for (const d of numbered) map[refKey({ type: "doc", value: String(d.number) })] = d;
  }
  return map;
}

/** What the references in these texts point at, for <Markdown refs>. */
export async function resolveRefs(texts: string[]): Promise<RefMap> {
  const refs = texts.flatMap(parseRefs);
  return refs.length ? lookUp(db(), refs) : {};
}

/** Call this in the same transaction as every save of text that can mention things. Internal to the repo folder. */
export async function saveLinks(sql: Tx, from: Source, text: string) {
  const refs = parseRefs(text);
  // A link to something deleted is kept, so that it is there again after a restore.
  const targets = refs.length ? Object.values(await lookUp(sql, refs, { numbersOfDeleted: true })) : [];
  const rows = [...new Map(targets.map((t) => [t.id, t])).values()]
    .filter((t) => t.id !== from.id)
    .map((t) => ({ from_type: from.type, from_id: from.id, to_type: t.type, to_id: t.id }));
  await sql`delete from links where from_type = ${from.type} and from_id = ${from.id}`;
  if (rows.length) await sql`insert into links ${sql(rows)} on conflict do nothing`;
}

/**
 * [[doc:Title]] can start or stop pointing at a doc without its own text changing, when a doc is created,
 * renamed, deleted or restored. Call this with the old and new titles. Internal to the repo folder.
 */
export async function relinkTitles(sql: Tx, titles: string[]) {
  for (const title of new Set(titles)) {
    const mentions = (column: string) =>
      sql`position('[[doc:' in lower(${sql(column)})) > 0 and position(lower(${title}) in lower(${sql(column)})) > 0`;
    const sources = await sql<(Source & { body: string })[]>`
      select 'task' as type, id, notes_md as body from tasks where ${mentions("notes_md")}
      union all select 'comment', id, body_md from comments where ${mentions("body_md")}
      union all select 'doc', id, body_md from docs where ${mentions("body_md")}`;
    for (const { type, id, body } of sources) await saveLinks(sql, { type, id }, body);
  }
}

/** The tasks and docs that mention this one, last changed first. A mention in a comment counts for its task. */
export async function listBacklinks(type: "task" | "doc", id: string): Promise<Backlink[]> {
  return db()<Backlink[]>`
    with sources as (
      select distinct case when k.from_type = 'comment' then 'task' else k.from_type end as type, coalesce(c.task_id, k.from_id) as id
      from links k left join comments c on k.from_type = 'comment' and c.id = k.from_id
      where k.to_type = ${type} and k.to_id = ${id}
    )
    select s.type, s.id, coalesce(t.number, d.number)::int as number, coalesce(t.title, d.title) as title
    from sources s
    left join tasks t on s.type = 'task' and t.id = s.id and t.deleted_at is null
    left join docs d on s.type = 'doc' and d.id = s.id and d.deleted_at is null
    where s.id <> ${id} and coalesce(t.id, d.id) is not null
    order by coalesce(t.updated_at, d.updated_at) desc, s.id`;
}

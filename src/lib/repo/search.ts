// One search across tasks, docs, comments and messages. Read only.
import { db } from "../db";
import type { SearchQuery, SearchType } from "../schemas";
import { SEARCH_TYPES } from "../schemas";
import { buildTsQuery, loosenQuery, MARK_START, MARK_STOP, readSnippet, taskNumberIn } from "../search";
import type { ActorRef, SearchResponse, SearchResult } from "./types";

type Hit = { type: SearchType; id: string; rank: number };
type Counts = Record<SearchType, number>;

// Titles weigh most. A comment or message has no title, so its text weighs the same as a task's notes.
const TITLED = "{0.1,0.2,0.4,1.0}";
const UNTITLED = "{0.4,0.4,0.4,1.0}";
// A short text is shown whole. A long one is cut down to the one or two places that match best.
const SHORT = 240;
const MARKS = `StartSel=${MARK_START},StopSel=${MARK_STOP}`;
const HEADLINE_WHOLE = `${MARKS},HighlightAll=true`;
const HEADLINE_PARTS = `${MARKS},MaxWords=30,MinWords=12,MaxFragments=2,FragmentDelimiter=" ... "`;
const ACTOR = (alias: string) =>
  `json_build_object('id', ${alias}.id, 'handle', ${alias}.handle, 'display_name', ${alias}.display_name, 'kind', ${alias}.kind)`;

/** Which kinds of thing the filters leave in play. Docs have no status, and messages have no status or list. */
function typesFor(f: SearchQuery, wanted: readonly SearchType[]): SearchType[] {
  return wanted.filter((t) => {
    if (t === "doc") return !f.status;
    if (t === "message") return !f.status && !f.list_id;
    return true;
  });
}

/** Every match as (type, id, rank, at), one select per kind of thing. Deleted tasks and docs never match. */
function matches(ts: string, f: SearchQuery, types: SearchType[], ranked = true) {
  const sql = db();
  const query = sql`to_tsquery('english', ${ts})`;
  // Ranking reads every matching row's words, so the query that only counts skips it.
  const rank = (weights: string, column: string) =>
    ranked ? sql`ts_rank_cd(${weights}::float4[], ${sql.unsafe(column)}, ${query}, 1)` : sql`0`;
  // A task filter also decides which comments show, because a comment follows its task.
  const taskFilter = sql`
    t.deleted_at is null
    ${f.include_archived ? sql`` : sql`and not l.archived`}
    ${f.status ? sql`and t.status in ${sql(f.status)}` : f.include_done ? sql`` : sql`and t.status <> 'done'`}
    ${f.list_id ? sql`and t.list_id = ${f.list_id}` : sql``}`;
  const parts = {
    task: sql`
      select 'task' as type, t.id, ${rank(TITLED, "t.search")} as rank, t.updated_at as at
      from tasks t join lists l on l.id = t.list_id
      where t.search @@ ${query} and ${taskFilter}`,
    doc: sql`
      select 'doc' as type, d.id, ${rank(TITLED, "d.search")} as rank, d.updated_at as at
      from docs d left join lists l on l.id = d.list_id
      where d.search @@ ${query} and d.deleted_at is null
        ${f.include_archived ? sql`` : sql`and l.archived is not true`}
        ${f.list_id ? sql`and d.list_id = ${f.list_id}` : sql``}`,
    comment: sql`
      select 'comment' as type, c.id, ${rank(UNTITLED, "c.search")} as rank, c.created_at as at
      from comments c join tasks t on t.id = c.task_id join lists l on l.id = t.list_id
      where c.search @@ ${query} and ${taskFilter}`,
    message: sql`
      select 'message' as type, m.id, ${rank(UNTITLED, "m.search")} as rank, m.created_at as at
      from messages m
      where m.search @@ ${query}`,
  };
  return types.map((t) => parts[t]).reduce((all, part) => sql`${all} union all ${part}`);
}

async function findHits(ts: string, f: SearchQuery, limit: number): Promise<{ hits: Hit[]; counts: Counts }> {
  const sql = db();
  const counts: Counts = { task: 0, doc: 0, comment: 0, message: 0 };
  // The counts ignore the type filter, so a screen can show how many of each kind there are while showing one.
  const countable = typesFor(f, SEARCH_TYPES);
  const shown = typesFor(f, f.type ?? SEARCH_TYPES);
  // An empty query is all stop words ("the") or punctuation. Postgres would match nothing, so don't ask.
  if (!ts || !countable.length) return { hits: [], counts };
  const [{ usable }] = await sql<{ usable: boolean }[]>`select numnode(to_tsquery('english', ${ts})) > 0 as usable`;
  if (!usable) return { hits: [], counts };
  // Two queries at once is quicker here than one that does both jobs.
  const [hits, totals] = await Promise.all([
    shown.length
      ? sql<Hit[]>`
          select h.type, h.id, h.rank::float8 as rank from (${matches(ts, f, shown)}) h
          order by h.rank desc, h.at desc, h.id
          limit ${limit} offset ${f.offset}`
      : ([] as Hit[]),
    sql<{ type: SearchType; n: number }[]>`
      select h.type, count(*)::int as n from (${matches(ts, f, countable, false)}) h group by h.type`,
  ]);
  for (const t of totals) counts[t.type] = t.n;
  return { hits: [...hits], counts };
}

type Detail = Omit<SearchResult, "rank" | "exact" | "snippet" | "snippet_marks" | "url"> & { marked: string };

/** Titles, links and highlighted snippets for one page of hits. The snippet work only runs for the rows shown. */
async function details(ts: string, hits: Hit[]): Promise<Map<string, Detail>> {
  const sql = db();
  const ids = (type: SearchType) => hits.filter((h) => h.type === type).map((h) => h.id);
  const headline = (column: string) => {
    const text = sql.unsafe(column);
    return sql`ts_headline('english', ${text}, to_tsquery('english', ${ts}),
      case when length(${text}) <= ${SHORT} then ${HEADLINE_WHOLE} else ${HEADLINE_PARTS} end) as marked`;
  };
  const run = <T extends Detail>(type: SearchType, query: (ids: string[]) => Promise<T[]>) => (ids(type).length ? query(ids(type)) : Promise.resolve([]));
  const rows = await Promise.all([
    run("task", (taskIds) => sql<Detail[]>`
      select 'task' as type, t.id, t.title, t.number::int as number, t.status, t.updated_at as at,
        json_build_object('id', l.id, 'name', l.name) as list, null as task, null as author, ${headline("t.notes_md")}
      from tasks t join lists l on l.id = t.list_id where t.id in ${sql(taskIds)}`),
    run("doc", (docIds) => sql<Detail[]>`
      select 'doc' as type, d.id, d.title, d.number::int as number, null as status, d.updated_at as at,
        case when l.id is null then null else json_build_object('id', l.id, 'name', l.name) end as list,
        null as task, null as author, ${headline("d.body_md")}
      from docs d left join lists l on l.id = d.list_id where d.id in ${sql(docIds)}`),
    run("comment", (commentIds) => sql<Detail[]>`
      select 'comment' as type, c.id, 'Comment on ' || t.title as title, null as number, t.status, c.created_at as at,
        json_build_object('id', l.id, 'name', l.name) as list,
        json_build_object('id', t.id, 'number', t.number::int, 'title', t.title) as task,
        ${sql.unsafe(ACTOR("a"))} as author, ${headline("c.body_md")}
      from comments c join tasks t on t.id = c.task_id join lists l on l.id = t.list_id join actors a on a.id = c.author_id
      where c.id in ${sql(commentIds)}`),
    run("message", (messageIds) => sql<Detail[]>`
      select 'message' as type, m.id, 'Message from ' || a.display_name as title, null as number, null as status, m.created_at as at,
        null as list, null as task, ${sql.unsafe(ACTOR("a"))} as author, ${headline("m.body_md")}
      from messages m join actors a on a.id = m.author_id where m.id in ${sql(messageIds)}`),
  ]);
  return new Map(rows.flat().map((r) => [r.id, r]));
}

/** Where a result opens in the web app. The doc and feed screens are still being built, so their paths are set here in one place. */
export function searchUrl(r: Pick<SearchResult, "type" | "id" | "number" | "task">): string {
  if (r.type === "task") return `/tasks/${r.number}`;
  if (r.type === "doc") return `/docs/${r.number}`;
  if (r.type === "comment") return `/tasks/${r.task!.number}#comment-${r.id}`;
  return `/feed?message=${r.id}`;
}

function toResult(d: Detail, rank: number, exact: boolean): SearchResult {
  const { marked, ...rest } = d;
  const snippet = readSnippet(marked);
  return { ...rest, url: searchUrl(d), snippet: snippet.text, snippet_marks: snippet.marks, rank, exact };
}

/** A typed task number goes straight to that task, even when it is done or its list is archived. */
async function taskByNumber(number: number): Promise<SearchResult | null> {
  const sql = db();
  const [t] = await sql<(Detail & { author: ActorRef | null })[]>`
    select 'task' as type, t.id, t.title, t.number::int as number, t.status, t.updated_at as at,
      json_build_object('id', l.id, 'name', l.name) as list, null as task, null as author, left(t.notes_md, ${SHORT}) as marked
    from tasks t join lists l on l.id = t.list_id
    where t.number = ${number} and t.deleted_at is null`;
  return t ? toResult(t, 1, true) : null;
}

/**
 * Finds anything by its words. Best match first, and a newer one first when two match equally.
 * Leaves out done tasks and archived lists unless asked, and always leaves out what was deleted.
 */
export async function search(f: SearchQuery): Promise<SearchResponse> {
  const number = taskNumberIn(f.q);
  const jump = number !== null && f.offset === 0 && (!f.type || f.type.includes("task")) ? await taskByNumber(number) : null;

  let q = f.q;
  let ts = buildTsQuery(q);
  let found = await findHits(ts, f, f.limit + 1);
  const none = () => SEARCH_TYPES.every((t) => found.counts[t] === 0);
  // Nothing of any type: the last word may be half typed past its stem ("meeti"), so try it a letter or two shorter.
  // The type filter doesn't count here, or an empty tab would change what was searched for.
  for (let tries = 0; tries < 2 && none() && !jump && f.offset === 0; tries++) {
    const looser = loosenQuery(q);
    if (!looser) break;
    q = looser;
    ts = buildTsQuery(q);
    found = await findHits(ts, f, f.limit + 1);
  }
  const loosened = q !== f.q && !none();

  const page = found.hits.slice(0, f.limit);
  const byId = await details(ts, page);
  // A row deleted between the two queries has no detail. Leave it out.
  const results = page.flatMap((h) => (byId.has(h.id) && h.id !== jump?.id ? [toResult(byId.get(h.id)!, h.rank, false)] : []));
  if (jump) results.unshift(jump);
  return {
    query: f.q,
    loosened_to: loosened ? q : null,
    results,
    counts: found.counts,
    has_more: found.hits.length > f.limit,
  };
}

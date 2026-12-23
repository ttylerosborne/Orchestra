import { db, tx, type Via } from "../db";
import type { ListCreate, ListUpdate } from "../schemas";
import { NotFoundError } from "./errors";
import { fetchPage, type Page, type PageQuery, type Sort } from "./page";
import { positionAfter } from "./position";
import type { Actor, List } from "./types";

const LIST_SELECT = `
  l.id, l.name, l.color, l.position, l.archived,
  (select count(*)::int from tasks t where t.list_id = l.id and t.deleted_at is null and t.parent_id is null and t.status <> 'done') as open_count`;

const IN_ORDER: Sort = { name: "order", dir: "asc", columns: [["l.position", "float8"], ["l.created_at", "timestamptz"], ["l.id", "uuid"]] };
type ListFilter = PageQuery & { archived?: boolean | "all" };

export async function listLists(f: ListFilter = {}): Promise<List[]> {
  return (await listListsPage(f)).rows;
}

export async function listListsPage({ archived = false, ...page }: ListFilter = {}): Promise<Page<List>> {
  const sql = db();
  return fetchPage<List>(IN_ORDER, page, ({ key, after, tail }) => sql`
    select ${sql.unsafe(LIST_SELECT)}, ${key} from lists l
    where ${archived === "all" ? sql`true` : sql`l.archived = ${archived}`} ${after}
    ${tail}`);
}

/** Finds a list, archived or not. */
export async function getList(id: string): Promise<List> {
  const sql = db();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new NotFoundError("list not found");
  const [l] = await sql<List[]>`select ${sql.unsafe(LIST_SELECT)} from lists l where l.id = ${id}`;
  if (!l) throw new NotFoundError("list not found");
  return l;
}

/** Internal, not re-exported. Archived ones too. */
export async function listsById(ids: string[]): Promise<List[]> {
  const sql = db();
  return sql<List[]>`select ${sql.unsafe(LIST_SELECT)} from lists l where l.id in ${sql(ids)}`;
}

/** For putting tasks in a list: an archived list doesn't take new ones. */
export async function requireOpenList(id: string): Promise<List> {
  const list = await getList(id);
  if (list.archived) throw new NotFoundError("list not found, it is archived");
  return list;
}

export async function createList(actor: Actor, input: ListCreate, via: Via): Promise<List> {
  const id = await tx(via, async (sql) => {
    const [l] = await sql<{ id: string }[]>`
      insert into lists (name, color, position, created_by, updated_by)
      values (${input.name}, ${input.color ?? null}, coalesce((select max(position) + 1 from lists), 0), ${actor.id}, ${actor.id})
      returning id`;
    return l.id;
  });
  return getList(id);
}

export async function updateList(actor: Actor, id: string, patch: ListUpdate, via: Via): Promise<List> {
  const list = await getList(id);
  const { after_id, ...fields } = patch;
  await tx(via, async (sql) => {
    const values: Record<string, unknown> = { ...fields, updated_by: actor.id };
    if (after_id !== undefined) {
      const siblings = await sql<{ id: string; position: number }[]>`
        select id, position from lists where not archived and id <> ${list.id} order by position, created_at for update`;
      values.position = await positionAfter(sql, actor.id, "lists", siblings, after_id, "after_id must be another list that isn't archived");
    }
    await sql`update lists set ${sql(values)} where id = ${list.id}`;
  });
  return getList(list.id);
}

/** Inbox list for tasks created without a list (for example quick-add from an agent). Internal, not re-exported. */
export async function defaultListId(actor: Actor, via: Via): Promise<string> {
  const sql = db();
  const [l] = await sql<{ id: string }[]>`select id from lists where not archived order by position, created_at limit 1`;
  if (l) return l.id;
  return (await createList(actor, { name: "Inbox" }, via)).id;
}

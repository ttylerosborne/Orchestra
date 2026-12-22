import { db, tx, type Via } from "../db";
import { NotFoundError } from "./errors";
import type { Actor, List } from "./types";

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

/** Inbox list for tasks created without a list (for example quick-add from an agent). Internal, not re-exported. */
export async function defaultListId(actor: Actor, via: Via): Promise<string> {
  const sql = db();
  const [l] = await sql<{ id: string }[]>`select id from lists where not archived order by position, created_at limit 1`;
  if (l) return l.id;
  return (await createList(actor, "Inbox", via)).id;
}

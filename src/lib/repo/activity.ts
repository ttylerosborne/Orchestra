import { db } from "../db";
import { fetchPage, type Page, type PageQuery, type Sort } from "./page";
import type { Activity } from "./types";

const NEWEST_FIRST: Sort = { name: "newest", dir: "desc", columns: [["g.created_at", "timestamptz"], ["g.id", "bigint"]] };

export async function listActivity(entityIds: string[], limit = 100): Promise<Activity[]> {
  return (await listActivityPage(entityIds, { limit })).rows;
}

export async function listActivityPage(entityIds: string[], page: PageQuery): Promise<Page<Activity>> {
  if (!entityIds.length) return { rows: [], next_cursor: null };
  const sql = db();
  return fetchPage<Activity>(NEWEST_FIRST, page, ({ key, after, tail }) => sql`
    select g.id::int as id, g.action, g.entity_type, g.entity_id, g.changes, g.via, g.created_at,
      (select name from owner_devices where id = g.device_id) as device,
      json_build_object('handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as actor, ${key}
    from activity_log g join actors a on a.id = g.actor_id
    where g.entity_id in ${sql(entityIds)} and g.action not in ('reordered', 'undone') ${after}
    ${tail}`);
}

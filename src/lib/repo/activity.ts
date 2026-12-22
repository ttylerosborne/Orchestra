import { db } from "../db";
import type { Activity } from "./types";

export async function listActivity(entityIds: string[], limit = 100): Promise<Activity[]> {
  if (!entityIds.length) return [];
  const sql = db();
  return sql<Activity[]>`
    select g.id::int as id, g.action, g.entity_type, g.entity_id, g.changes, g.via, g.created_at,
      json_build_object('handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as actor
    from activity_log g join actors a on a.id = g.actor_id
    where g.entity_id in ${sql(entityIds)} and g.action not in ('reordered', 'undone')
    order by g.created_at desc, g.id desc
    limit ${limit}`;
}

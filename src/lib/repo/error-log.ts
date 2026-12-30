// What went wrong lately. Written by the server itself, so it takes no actor to blame for the write and leaves no history.
import { db } from "../db";
import { loggedFailure } from "../failure";
import type { ErrorSource } from "../schemas";
import { fetchPage, type Page, type PageQuery, type Sort } from "./page";
import type { Actor, LoggedError } from "./types";

export const KEEP_DAYS = 30;
/**
 * Most rows one actor can add in an hour, so an agent stuck in a loop can't fill the free database.
 * Its own mistakes and faults of ours are counted apart, so the first can't hide the second.
 */
export const MAX_PER_HOUR = 100;
/** Less when nobody is signed in, counted for each route, so noise in one place can't hide a fault in another. */
export const MAX_PER_HOUR_UNKNOWN = 20;

const NEWEST_FIRST: Sort = { name: "newest", dir: "desc", columns: [["e.at", "timestamptz"], ["e.id", "bigint"]] };

/** Never throws: failing to log must not become a second error. */
export async function logError(e: unknown, at: { source: ErrorSource; route: string; actor: Actor | null }): Promise<void> {
  try {
    const { status, code, message } = loggedFailure(e);
    const sql = db();
    const route = at.route.slice(0, 200);
    const actorId = at.actor?.id ?? null;
    await sql`
      insert into error_log (source, route, status, code, message, actor_id)
      select ${at.source}, ${route}, ${status}, ${code}, ${message}, ${actorId}::uuid
      where (
        select count(*) from error_log
        where actor_id is not distinct from ${actorId}::uuid and at > now() - interval '1 hour' and (status >= 500) = ${status >= 500}
          and (actor_id is not null or route = ${route})
      ) < ${actorId ? MAX_PER_HOUR : MAX_PER_HOUR_UNKNOWN}`;
    await sql`delete from error_log where at < now() - make_interval(days => ${KEEP_DAYS})`;
  } catch (failed) {
    console.error("error log", failed);
  }
}

/** Newest first. */
export async function listErrors(q: { actorId?: string } & PageQuery): Promise<Page<LoggedError>> {
  const sql = db();
  return fetchPage<LoggedError>(NEWEST_FIRST, q, ({ key, after, tail }) => sql`
    select e.id::int as id, e.at, e.source, e.route, e.status, e.code, e.message,
      case when a.id is null then null
        else json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) end as actor, ${key}
    from error_log e left join actors a on a.id = e.actor_id
    where e.at > now() - make_interval(days => ${KEEP_DAYS}) ${q.actorId ? sql`and e.actor_id = ${q.actorId}` : sql``} ${after}
    ${tail}`);
}

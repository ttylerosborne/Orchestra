import { db } from "../db";
import { judge, type Health } from "../health";

/**
 * Throws when the database can't be reached.
 * The nightly backup (P0.7) records itself by setting last_backup_at in server_settings to the time, as ISO text.
 */
export async function getHealth(): Promise<Health> {
  const sql = db();
  const applied = await sql<{ name: string }[]>`select name from schema_migrations`;
  const names = applied.map((r) => r.name);
  // Before migration 020 has run there is no error log to count, and that should read as "behind", not as "down".
  const [log] = await sql<{ there: boolean }[]>`select to_regclass('public.error_log') is not null as there`;
  const [errors] = log.there
    ? await sql<{ n: number }[]>`select count(*)::int as n from error_log where at > now() - interval '1 day'`
    : [{ n: 0 }];
  const [row] = await sql<{ backup_at: string | null; pending: number; stuck: number; failed: number }[]>`
    select
      (select value from server_settings where name = 'last_backup_at') as backup_at,
      count(*) filter (where d.status = 'pending')::int as pending,
      -- Pausing holds deliveries back on purpose, so those are not stuck.
      count(*) filter (where d.status = 'pending' and d.next_attempt_at < now() - interval '15 minutes'
        and not a.paused and not author.paused
        and not exists (select 1 from server_settings where name = 'agents_paused' and value = 'true'))::int as stuck,
      count(*) filter (where d.status = 'failed' and d.finished_at > now() - interval '7 days')::int as failed
    from webhook_deliveries d join mentions n on n.id = d.mention_id join actors a on a.id = n.actor_id join actors author on author.id = n.created_by`;
  const backup_at = row.backup_at ? new Date(row.backup_at) : null;
  return judge({ ...row, applied: names, backup_at, errors_last_day: errors.n });
}

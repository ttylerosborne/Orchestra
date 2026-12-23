import { db } from "../db";
import { FREE_LIMITS, measure, type Usage } from "../usage";

/** How much of the free plan is used. */
export async function getUsage(): Promise<{ files: Usage; database: Usage }> {
  const sql = db();
  const [row] = await sql<{ database: number; attached: number; can_read_storage: boolean }[]>`
    select
      -- Supabase counts every database in the project, its own small ones included.
      (select sum(pg_database_size(oid)) from pg_database where has_database_privilege(oid, 'connect'))::float8 as database,
      -- Removed files count too, because their bytes are kept.
      (select coalesce(sum(size_bytes), 0) from attachments)::float8 as attached,
      coalesce(has_schema_privilege(to_regnamespace('storage')::oid, 'usage')
        and has_table_privilege(to_regclass('storage.objects')::oid, 'select'), false) as can_read_storage`;
  let files = row.attached;
  if (row.can_read_storage) {
    // Supabase's own list also has uploads that were started and never finished.
    // Take the bigger number, in case row level security hides part of that list.
    const [stored] = await sql<{ bytes: number }[]>`
      select coalesce(sum((metadata->>'size')::bigint), 0)::float8 as bytes from storage.objects`;
    files = Math.max(stored.bytes, files);
  }
  return { files: measure(files, FREE_LIMITS.files), database: measure(row.database, FREE_LIMITS.database) };
}

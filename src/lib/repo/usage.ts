import { db } from "../db";
import { FREE_LIMITS, measure, type Usage } from "../usage";

/** How much of the free plan is used. */
export async function getUsage(): Promise<{ files: Usage; database: Usage }> {
  const sql = db();
  const [row] = await sql<{ database: number; attached: number; can_read_storage: boolean }[]>`
    select pg_database_size(current_database())::float8 as database,
      -- Removed files count too, because their bytes are kept.
      (select coalesce(sum(size_bytes), 0) from attachments)::float8 as attached,
      coalesce(has_schema_privilege(to_regnamespace('storage')::oid, 'usage')
        and has_table_privilege(to_regclass('storage.objects')::oid, 'select'), false) as can_read_storage`;
  let files = row.attached;
  if (row.can_read_storage) {
    // Supabase's own list also has uploads that were started and never finished.
    const [stored] = await sql<{ bytes: number }[]>`
      select coalesce(sum((metadata->>'size')::bigint), 0)::float8 as bytes from storage.objects`;
    files = stored.bytes;
  }
  return { files: measure(files, FREE_LIMITS.files), database: measure(row.database, FREE_LIMITS.database) };
}

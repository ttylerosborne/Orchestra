import type postgres from "postgres";

// One row per table: which columns point at a row that is copied too, and what a copy changes. A copied id is worked
// out from the original and the number of the copy, so links between copies stay right without any bookkeeping.
const copy = (column: string) => `md5(${column}::text || n)::uuid`;
const AGES = "- n * interval '1 day'";
const DATES = ["created_at", "updated_at", "completed_at", "answered_at", "read_at", "delivered_at", "seen_at", "replied_at"];
const TABLES: Record<string, Record<string, string>> = {
  tasks: { id: copy("id"), number: "number + n * 10000", parent_id: copy("parent_id"), due_date: "due_date - n", position: "position + n * 1000" },
  docs: { id: copy("id"), number: "number + n * 10000", title: "title || ' ' || n" },
  messages: { id: copy("id"), reply_to_id: copy("reply_to_id"), thread_id: copy("thread_id") },
  mentions: { id: copy("id"), message_id: copy("message_id") },
  owner_replies: { message_id: copy("message_id") },
  requests: { id: copy("id"), about_id: copy("about_id"), answer_message_id: copy("answer_message_id") },
  comments: { id: copy("id"), task_id: copy("task_id") },
  links: { from_id: copy("from_id"), to_ref: "case when to_ref ~ '^[0-9]+$' then (to_ref::int + n * 10000)::text else to_ref || ' ' || n end" },
  activity_log: { entity_id: copy("entity_id") },
};
// Old work is finished work: a copy counts as done, answered and read.
const FINISHED: Record<string, Record<string, string>> = {
  tasks: { status: "'done'", completed_at: `coalesce(completed_at, updated_at) ${AGES}` },
  owner_replies: { read_at: `coalesce(read_at, created_at) ${AGES}` },
  requests: { status: "case status when 'open' then 'withdrawn' else status end" },
};

/**
 * Makes the demo data `times` as big, as if Tyler had used Orchestra for that much longer. Lists and agents stay the same.
 * With finished off, the copies are open too, which no real workspace looks like, but it shows which queries don't scale.
 */
export async function multiply(sql: postgres.Sql, times: number, { finished = true } = {}) {
  await sql.begin(async (t) => {
    // Without the triggers, which would check every parent and log every copy.
    await t`set local session_replication_role = replica`;
    for (const [table, changes] of Object.entries(TABLES)) {
      const columns = await t<{ name: string }[]>`
        select attname as name from pg_attribute
        where attrelid = ${table}::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attidentity = '' order by attnum`;
      const names = columns.map((c) => c.name);
      const values = names.map((name) => {
        const changed = (finished && FINISHED[table]?.[name]) || changes[name];
        return changed ?? (DATES.includes(name) ? `${name} ${AGES}` : name);
      });
      await t.unsafe(`insert into ${table} (${names.join(", ")}) select ${values.join(", ")} from ${table}, generate_series(1, ${Number(times) - 1}) n order by n desc`);
    }
  });
  await sql`vacuum analyze`;
}

import { readFile } from "node:fs/promises";
import { connect, pgEnv, pipe, withGpg } from "./tools.mjs";

const LOCK_DOWN = new URL("../../db/migrations/006_lock_down_migrations_table.sql", import.meta.url);

/** Puts an encrypted backup into an empty database, all of it or nothing. The unlocked data is never written to disk. */
export async function restoreInto(address, file, passphrase) {
  const sql = connect(address);
  try {
    const [{ n }] = await sql`select count(*)::int as n from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm')`;
    if (n) throw new Error(`That database already has ${n} tables, so nothing was restored. Use a new, empty one.`);
    // pg_restore uses settings that an older database doesn't know.
    const [{ server }] = await sql`select current_setting('server_version_num')::int / 10000 as server`;
    const tool = Number((await pipe({ command: "pg_restore", args: ["--version"] })).match(/(\d+)/)?.[1]);
    if (server < tool) throw new Error(`That database is Postgres ${server} and your pg_restore is version ${tool}. Use a database of version ${tool} or newer.`);
    const env = pgEnv(address);
    await withGpg(passphrase, async (gpg) => {
      // gpg only notices a changed file when it reaches the end, and by then pg_restore could have saved it all.
      await pipe(gpg.check(file));
      await pipe(gpg.decrypt(file), {
        command: "pg_restore",
        // --schema leaves out "create schema public", which every database already has.
        args: ["--schema=public", "--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error", `--dbname=${env.PGDATABASE}`],
        env,
      });
    });
    // A new Supabase project lets its public API roles touch new tables. Take that away again, as the migration did.
    await sql.unsafe(await readFile(LOCK_DOWN, "utf8"));
  } finally {
    await sql.end();
  }
}

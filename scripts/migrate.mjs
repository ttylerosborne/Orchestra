// Applies db/migrations/*.sql in order, once each. Safe to run on every production deploy.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

// Preview builds may share the live database, and an unmerged migration must never reach it.
// Set MIGRATE_PREVIEWS=1 for Preview in Vercel only once previews have their own database.
if (process.env.VERCEL_ENV === "preview" && process.env.MIGRATE_PREVIEWS !== "1") {
  console.log("migrate: skipped on a preview build");
  process.exit(0);
}

const url =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL;

if (!url) {
  console.warn(
    process.env.VERCEL
      ? "migrate: no database URL yet. Connect Supabase to this Vercel project (Storage tab), then redeploy."
      : "migrate: no database URL set, skipping",
  );
  process.exit(0);
}

const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
const dir = path.join(process.cwd(), "db", "migrations");

try {
  await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const body = await readFile(path.join(dir, file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into schema_migrations (name) values (${file})`;
    });
    console.log(`migrate: applied ${file}`);
  }
  console.log("migrate: up to date");
} finally {
  await sql.end();
}

import postgres from "postgres";

declare global {
  var __orchestraSql: postgres.Sql | undefined;
}

function databaseUrl(): string {
  // Supabase's Vercel integration sets POSTGRES_URL (pooled). DATABASE_URL wins for local dev and tests.
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error("DATABASE_URL (or POSTGRES_URL) is not set");
  return url;
}

export function db(): postgres.Sql {
  if (!globalThis.__orchestraSql) {
    const url = databaseUrl();
    const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    globalThis.__orchestraSql = postgres(url, {
      max: 5,
      prepare: false, // required for Supabase's transaction pooler
      ssl: isLocal ? false : "require",
      idle_timeout: 20,
      onnotice: () => {},
    });
  }
  return globalThis.__orchestraSql;
}

export type Via = "web" | "api" | "mcp" | "system";

/** Run work in a transaction that tags activity rows with how the change arrived. */
export async function tx<T>(via: Via, fn: (sql: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await db().begin(async (sql) => {
    await sql`select set_config('orchestra.via', ${via}, true)`;
    return fn(sql);
  })) as T;
}

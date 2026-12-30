import { AsyncLocalStorage } from "node:async_hooks";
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

const device = new AsyncLocalStorage<string | null>();

/** Runs an API call of Tyler's. What it changes through the API is noted in history as made on this device. */
export const onDevice = <T>(id: string | null, fn: () => Promise<T>): Promise<T> => device.run(id, fn);

/** Every write holds this lock, shared with other writes. listChanges takes it alone to wait for them. */
export const WRITERS_LOCK = 7215;

/** Waits until every write in progress has finished, and holds off new ones until this transaction ends. Keep that short. */
export async function lockOutWriters(sql: postgres.TransactionSql) {
  await sql`select pg_advisory_xact_lock(${WRITERS_LOCK})`;
}

/**
 * Run work in a transaction that tags activity rows with how the change arrived. All writes to user data go
 * through here. The lock comes first, before any row is locked, so waiting for it can't cause a deadlock.
 */
export async function tx<T>(via: Via, fn: (sql: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await db().begin(async (sql) => {
    await sql`select pg_advisory_xact_lock_shared(${WRITERS_LOCK})`;
    const deviceId = (via === "api" && device.getStore()) || "";
    await sql`select set_config('orchestra.via', ${via}, true), set_config('orchestra.device', ${deviceId}, true)`;
    return fn(sql);
  })) as T;
}

export const BAD_TEXT = "Text can't contain null characters";
/** Postgres can't store a null character in text, and says so with this code. */
export const isBadText = (e: unknown) => e instanceof Error && "code" in e && e.code === "22021"; // by code, because the build bundles the driver twice

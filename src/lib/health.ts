// Whether Orchestra is well, from what the data layer measured.

/** Set by next.config.ts at build time: the migrations this version of the code was built with. */
export const BUILT_WITH = (process.env.MIGRATIONS ?? "").split(",").filter(Boolean);
/** A nightly backup that is this old was missed. */
const BACKUP_LATE_HOURS = 36;

export type Health = {
  ok: boolean;
  /** Migrations this version needs that the database doesn't have. */
  missing_migrations: string[];
  /** none: no backup has ever been recorded. Not a failure, because backups are not set up yet. */
  backup: { state: "ok" | "late" | "none"; last_at: string | null };
  /** stuck: waiting well past their time, so the job that retries them isn't running. failed: gave up in the last 7 days. */
  deliveries: { pending: number; stuck: number; failed: number };
  errors_last_day: number;
};

/** What anyone may see: no numbers, dates or names. */
export type PublicHealth = {
  ok: boolean;
  checks: { database: "ok" | "down"; migrations: "ok" | "behind" | "unknown"; backup: "ok" | "late" | "none" | "unknown"; deliveries: "ok" | "stuck" | "unknown" };
};

type Measured = { applied: string[]; backup_at: Date | null; pending: number; stuck: number; failed: number; errors_last_day: number };

export function judge(m: Measured, needed = BUILT_WITH, now = new Date()): Health {
  const missing_migrations = needed.filter((name) => !m.applied.includes(name));
  const age = m.backup_at ? now.getTime() - m.backup_at.getTime() : 0;
  const state = !m.backup_at ? "none" : age > BACKUP_LATE_HOURS * 3600_000 ? "late" : "ok";
  return {
    ok: !missing_migrations.length && state !== "late" && !m.stuck,
    missing_migrations,
    backup: { state, last_at: m.backup_at?.toISOString() ?? null },
    deliveries: { pending: m.pending, stuck: m.stuck, failed: m.failed },
    errors_last_day: m.errors_last_day,
  };
}

/** Null means the database didn't answer. */
export function publicHealth(h: Health | null): PublicHealth {
  if (!h) return { ok: false, checks: { database: "down", migrations: "unknown", backup: "unknown", deliveries: "unknown" } };
  return {
    ok: h.ok,
    checks: { database: "ok", migrations: h.missing_migrations.length ? "behind" : "ok", backup: h.backup.state, deliveries: h.deliveries.stuck ? "stuck" : "ok" },
  };
}

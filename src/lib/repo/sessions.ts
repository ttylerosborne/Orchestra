// "Sign out everywhere". Sessions are signed cookies with nothing stored, so what is stored is the moment they stopped counting.
import { db, tx } from "../db";

const CUTOFF = "sessions_cutoff";

/** Sessions made at this time or before are over. Null if "Sign out everywhere" was never used. */
export async function sessionsCutoff(): Promise<number | null> {
  const [row] = await db()<{ value: string }[]>`select value from server_settings where name = ${CUTOFF}`;
  return row ? Number(row.value) : null;
}

/** Ends every session there is, on every device. The next sign-in makes a new one. */
export async function signOutEverywhere(now = Date.now()) {
  await tx("web", (sql) => sql`
    insert into server_settings (name, value) values (${CUTOFF}, ${String(now)})
    on conflict (name) do update set value = excluded.value, updated_at = now()`);
}

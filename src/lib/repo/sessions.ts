// "Sign out everywhere". Sessions are signed cookies with nothing stored, so what is stored is the moment they stopped counting.
import { db, tx } from "../db";
import { issuedAfter, readSession } from "../session";
import { isDeviceSignedIn } from "./devices";

const CUTOFF = "sessions_cutoff";

/** Sessions made at this time or before are over. Null if "Sign out everywhere" was never used. */
export async function sessionsCutoff(): Promise<number | null> {
  const [row] = await db()<{ value: string }[]>`select value from server_settings where name = ${CUTOFF}`;
  return row ? Number(row.value) : null;
}

/** Whether a session cookie still counts: signed by us, not expired, not signed out everywhere, and its device not revoked. */
export async function isSessionLive(token: string | undefined): Promise<boolean> {
  const session = await readSession(token);
  if (!session || !issuedAfter(session.issuedAt, await sessionsCutoff())) return false;
  return session.deviceId === null || isDeviceSignedIn(session.deviceId);
}

/** Ends every session there is, on every device, signs out the iPhone app, cancels app approvals that weren't picked up yet, and turns notifications off there, because a lost one would keep showing what agents write. */
export async function signOutEverywhere(now = Date.now()) {
  await tx("web", async (sql) => {
    await sql`
      insert into server_settings (name, value) values (${CUTOFF}, ${String(now)})
      on conflict (name) do update set value = excluded.value, updated_at = now()`;
    // A connection shows in Settings only once the app picks up its code, so one that is still on its way would slip by unseen.
    await sql`update oauth_grants set revoked_at = now() where code_used_at is null and revoked_at is null`;
    await sql`update owner_devices set revoked_at = now() where revoked_at is null`;
    await sql`update push_devices set removed_at = coalesce(removed_at, now()), gone = false where removed_at is null or gone`;
  });
}

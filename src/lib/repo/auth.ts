// API keys and the login rate limit.
import { createHash, randomBytes } from "node:crypto";
import { db, tx } from "../db";
import type { Actor } from "./types";

function hashKey(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

/** Revokes any live key and issues a new one. Internal to the repo folder, so not re-exported from index.ts. */
export async function issueKey(sql: ReturnType<typeof db> | Parameters<Parameters<typeof tx>[1]>[0], actorId: string, handle: string) {
  const raw = `orc_${handle}_${randomBytes(24).toString("base64url")}`;
  const prefix = raw.slice(0, handle.length + 9);
  await sql`update api_keys set revoked_at = now() where actor_id = ${actorId} and revoked_at is null`;
  await sql`insert into api_keys (actor_id, prefix, key_hash) values (${actorId}, ${prefix}, ${hashKey(raw)})`;
  return raw;
}

export async function actorForApiKey(raw: string | null | undefined): Promise<Actor | null> {
  if (!raw || !raw.startsWith("orc_")) return null;
  const sql = db();
  const [row] = await sql<(Actor & { key_id: string })[]>`
    select a.id, a.kind, a.handle, a.display_name, a.trigger_mode, a.active, k.id as key_id
    from api_keys k join actors a on a.id = k.actor_id
    where k.key_hash = ${hashKey(raw)} and k.revoked_at is null and a.active`;
  if (!row) return null;
  await sql`update api_keys set last_used_at = now() where id = ${row.key_id}`;
  const { key_id: _unused, ...actor } = row;
  void _unused;
  return actor;
}

// ---------- login rate limit ----------

export async function recentFailedLogins(ip: string): Promise<number> {
  const [r] = await db()<{ n: number }[]>`
    select count(*)::int as n from login_attempts where ip = ${ip} and not ok and created_at > now() - interval '15 minutes'`;
  return r.n;
}

export async function recordLogin(ip: string, ok: boolean) {
  await db()`insert into login_attempts (ip, ok) values (${ip}, ${ok})`;
}

// API keys and the login rate limit.
import { createHash, randomBytes } from "node:crypto";
import { db, tx } from "../db";
import type { Actor } from "./types";

function hashKey(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

/** Revokes any live key and issues a new one. Internal to the repo folder, so not re-exported from index.ts. */
export async function issueKey(sql: ReturnType<typeof db> | Parameters<Parameters<typeof tx>[1]>[0], actorId: string, handle: string, by: Actor) {
  const raw = `orc_${handle}_${randomBytes(24).toString("base64url")}`;
  const prefix = raw.slice(0, handle.length + 9);
  // One at a time per agent, so two requests at once can't both leave a working key.
  await sql`select 1 from actors where id = ${actorId} for update`;
  // An end date that is still to come carries over, so replacing a key never makes it last longer than planned.
  const [old] = await sql<{ expires_at: Date | null }[]>`
    update api_keys set revoked_at = now(), updated_by = ${by.id} where actor_id = ${actorId} and revoked_at is null
    returning case when expires_at > now() then expires_at end as expires_at`;
  await sql`insert into api_keys (actor_id, prefix, key_hash, updated_by, expires_at) values (${actorId}, ${prefix}, ${hashKey(raw)}, ${by.id}, ${old?.expires_at ?? null})`;
  return raw;
}

export async function actorForApiKey(raw: string | null | undefined): Promise<Actor | null> {
  if (!raw || !raw.startsWith("orc_")) return null;
  const sql = db();
  const [row] = await sql<(Actor & { key_id: string })[]>`
    select a.id, a.kind, a.handle, a.display_name, a.trigger_mode, a.active, k.id as key_id
    from api_keys k join actors a on a.id = k.actor_id
    where k.key_hash = ${hashKey(raw)} and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()) and a.active`;
  if (!row) return null;
  await sql`update api_keys set last_used_at = now() where id = ${row.key_id}`;
  const { key_id: _unused, ...actor } = row;
  void _unused;
  return actor;
}

// ---------- login rate limit ----------

export const LOGIN_WINDOW_MINUTES = 15;
/** Wrong passwords one network may send in a window. */
export const LOGIN_MAX_PER_IP = 10;
/** Wrong passwords everyone together may send in a window, before only known networks may try. */
export const LOGIN_MAX_TOTAL = 100;
const KNOWN_NETWORK_DAYS = 30;

/**
 * What the limit counts as one caller. An IPv6 customer usually holds a whole /64, so those
 * count as one. Anything else (IPv4, or no address at all) is used as it is.
 */
export function loginBucket(ip: string): string {
  const raw = ip.trim().toLowerCase().slice(0, 64);
  if (!raw.includes(":") || raw.includes(".")) return raw || "unknown";
  const [head, tail = ""] = raw.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = raw.includes("::") ? [...left, ...Array(Math.max(8 - left.length - right.length, 0)).fill("0"), ...right] : left;
  if (groups.length !== 8) return raw;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export type LoginResult = "ok" | "wrong" | "limited";

/**
 * Checks the limits, tries the password and records the try, as one step per caller, so a burst
 * of tries sent at the same moment can't all slip in under the limit.
 * A network that signed in during the last 30 days is not held back by the overall limit, so
 * someone guessing from many addresses can't lock the owner out.
 */
export async function attemptLogin(ip: string, passwordIsRight: () => boolean): Promise<LoginResult> {
  const bucket = loginBucket(ip);
  const result = await db().begin(async (sql) => {
    await sql`select pg_advisory_xact_lock(hashtextextended('login:' || ${bucket}, 0))`;
    const [n] = await sql<{ mine: number; total: number; known: boolean }[]>`
      select
        count(*) filter (where ip = ${bucket} and not ok and created_at > now() - make_interval(mins => ${LOGIN_WINDOW_MINUTES}))::int as mine,
        count(*) filter (where not ok and created_at > now() - make_interval(mins => ${LOGIN_WINDOW_MINUTES}))::int as total,
        coalesce(bool_or(ip = ${bucket} and ok), false) as known
      from login_attempts
      where created_at > now() - make_interval(days => ${KNOWN_NETWORK_DAYS})`;
    if (n.mine >= LOGIN_MAX_PER_IP) return "limited";
    if (n.total >= LOGIN_MAX_TOTAL && !n.known) return "limited";
    const ok = passwordIsRight();
    await sql`insert into login_attempts (ip, ok) values (${bucket}, ${ok})`;
    return ok ? "ok" : "wrong";
  });
  // Old tries are no use to the limit. Clearing them here keeps the table small.
  if (result === "ok") await db()`delete from login_attempts where created_at < now() - make_interval(days => ${KNOWN_NETWORK_DAYS})`;
  return result as LoginResult;
}

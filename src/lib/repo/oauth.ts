// Apps signed in with OAuth: approvals, codes, tokens and connections. The rules for requests are in src/lib/oauth.ts.
import { createHash, randomBytes } from "node:crypto";
import type postgres from "postgres";
import { db } from "../db";
import { pkceMatches } from "../oauth";
import { ValidationError } from "./errors";
import type { Actor } from "./types";

export const CODE_MINUTES = 5;
export const ACCESS_TOKEN_SECONDS = 3600;
/** A connection nobody uses for this long has to be made again. Each use starts the count over. */
export const REFRESH_TOKEN_DAYS = 90;
/** An app whose answer got lost, or that asks twice at once, may use the same refresh token again this soon. */
export const REFRESH_GRACE_SECONDS = 60;

/** A connection (oauth_grants g) that can still get in. */
export const LIVE_CONNECTION = `(
  g.revoked_at is null and g.code_used_at is not null
  and exists (select 1 from oauth_tokens t where t.grant_id = g.id and t.used_at is null and t.expires_at > now())
)`;

const hash = (raw: string) => createHash("sha256").update(raw).digest("hex");
const secret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;

export type TokenPair = { access_token: string; refresh_token: string };

/** Tyler said yes: the app may work as this agent. Returns the one-time code that the app trades for tokens. */
export async function approveApp(input: { agentId: string; clientId: string; redirectUri: string; codeChallenge: string }): Promise<string> {
  const sql = db();
  // Approvals that were never picked up are of no use to anyone.
  await sql`delete from oauth_grants where code_used_at is null and code_expires_at < now() - interval '1 day'`;
  const code = secret("oac");
  const made = await sql`
    insert into oauth_grants (actor_id, client_id, redirect_uri, code_hash, code_challenge, code_expires_at)
    select id, ${input.clientId}, ${input.redirectUri}, ${hash(code)}, ${input.codeChallenge}, now() + make_interval(mins => ${CODE_MINUTES})
    from actors where id::text = ${input.agentId} and kind = 'agent' and active
    returning id`;
  if (!made.length) throw new ValidationError("Pick an agent");
  return code;
}

/**
 * For when a session is ended because someone else may have it. A connection shows in Settings only once the app
 * picks up its code, so one that is still on its way would slip by unseen.
 */
export const cancelWaitingApprovals = (sql: postgres.TransactionSql) =>
  sql`update oauth_grants set revoked_at = now() where code_used_at is null and revoked_at is null`;

async function issueTokens(sql: postgres.TransactionSql, grantId: string, parentId: string | null = null): Promise<TokenPair> {
  const pair = { access_token: secret("oat"), refresh_token: secret("ort") };
  await sql`delete from oauth_tokens where grant_id = ${grantId} and expires_at < now()`;
  await sql`
    insert into oauth_tokens (grant_id, kind, token_hash, expires_at, parent_id) values
      (${grantId}, 'access', ${hash(pair.access_token)}, now() + make_interval(secs => ${ACCESS_TOKEN_SECONDS}), null),
      (${grantId}, 'refresh', ${hash(pair.refresh_token)}, now() + make_interval(days => ${REFRESH_TOKEN_DAYS}), ${parentId})`;
  return pair;
}

/** Ends a connection because a code or token that was already used came back. */
const revokeCopied = (sql: postgres.TransactionSql, grantId: string) => sql`update oauth_grants set revoked_at = clock_timestamp(), ended_by = 'copied' where id = ${grantId} and revoked_at is null`;

/** Trades the one-time code for tokens. Null if it is wrong, expired or used. A used one also ends the connection, since someone copied it. */
export async function exchangeCode(input: { code: string; clientId: string; redirectUri: string | null; verifier: string }): Promise<TokenPair | null> {
  return (await db().begin(async (sql) => {
    const [g] = await sql<{ id: string; actor_id: string; client_id: string; redirect_uri: string; code_challenge: string; used: boolean; live: boolean }[]>`
      select g.id, g.actor_id, g.client_id, g.redirect_uri, g.code_challenge, g.code_used_at is not null as used,
        (g.revoked_at is null and g.code_expires_at > now() and a.active) as live
      from oauth_grants g join actors a on a.id = g.actor_id
      where g.code_hash = ${hash(input.code)} for update of g`;
    if (!g) return null;
    if (g.used) {
      await revokeCopied(sql, g.id);
      return null;
    }
    if (!g.live || g.client_id !== input.clientId || !pkceMatches(input.verifier, g.code_challenge)) return null;
    if (input.redirectUri !== null && input.redirectUri !== g.redirect_uri) return null;
    // One connect at a time, so two at the same moment see each other below.
    await sql`select pg_advisory_xact_lock(hashtextextended('oauth-connect', 0))`;
    // The clock now, not when this began: it may have waited for another connect, and the history goes by these times.
    await sql`update oauth_grants set code_used_at = clock_timestamp() where id = ${g.id}`;
    // Connecting Claude again as the same agent replaces the old connection. Orchestra isn't told when it is removed in Claude.
    // Local apps share one id, so there a second one may well be another program.
    if (g.client_id === "claude") {
      await sql`
        update oauth_grants set revoked_at = clock_timestamp(), ended_by = 'newer'
        where actor_id = ${g.actor_id} and client_id = ${g.client_id} and id <> ${g.id} and code_used_at is not null and revoked_at is null`;
    }
    return issueTokens(sql, g.id);
  })) as TokenPair | null;
}

/** Trades a refresh token for new tokens. Each works once. An old one coming back later was copied, so it ends the connection. */
export async function refreshTokens(input: { refreshToken: string; clientId: string }): Promise<TokenPair | null> {
  return (await db().begin(async (sql) => {
    // The grant is locked first, so two tries at once take turns and the second sees that the first used the token.
    const [g] = await sql<{ id: string; client_id: string; live: boolean }[]>`
      select g.id, g.client_id, (g.revoked_at is null and a.active) as live
      from oauth_grants g join actors a on a.id = g.actor_id
      where g.id = (select grant_id from oauth_tokens where token_hash = ${hash(input.refreshToken)} and kind = 'refresh') for update of g`;
    if (!g?.live || g.client_id !== input.clientId) return null;
    const [t] = await sql<{ id: string; parent_id: string | null; expired: boolean; used: boolean; in_grace: boolean; moved_on: boolean }[]>`
      select id, parent_id, expires_at <= now() as expired, used_at is not null as used,
        coalesce(used_at > now() - make_interval(secs => ${REFRESH_GRACE_SECONDS}), false) as in_grace,
        exists (select 1 from oauth_tokens c where c.parent_id = r.id and c.used_at is not null) as moved_on
      from oauth_tokens r where token_hash = ${hash(input.refreshToken)}`;
    if (!t || t.expired) return null;
    if (t.used && !t.in_grace) {
      await revokeCopied(sql, g.id);
      return null;
    }
    // The app already used what came from this token, so it got its answer and this isn't a retry.
    if (t.used && t.moved_on) return null;
    // Keeps the first time it was used, so asking again can't stretch the grace.
    await sql`update oauth_tokens set used_at = clock_timestamp() where id = ${t.id} and used_at is null`;
    // Two tokens can come from one, if it was sent twice within the grace. The first to move on wins, and the other
    // counts as used long ago, so if a copier holds it their next try ends the connection.
    if (t.parent_id) await sql`update oauth_tokens set used_at = to_timestamp(0) where parent_id = ${t.parent_id} and id <> ${t.id}`;
    return issueTokens(sql, g.id, t.id);
  })) as TokenPair | null;
}

/** Who an access token works as. These are only good for the MCP server. The REST API takes keys. */
export async function actorForAccessToken(raw: string | null | undefined): Promise<Actor | null> {
  if (!raw || !raw.startsWith("oat_")) return null;
  const [row] = await db()<Actor[]>`
    with live as (
      update oauth_grants g set last_used_at = now()
      from oauth_tokens t, actors a
      where t.token_hash = ${hash(raw)} and t.kind = 'access' and t.expires_at > now()
        and g.id = t.grant_id and g.revoked_at is null and a.id = g.actor_id and a.active
      returning g.actor_id
    )
    select a.id, a.kind, a.handle, a.display_name, a.trigger_mode, a.active from actors a join live on live.actor_id = a.id`;
  return row ?? null;
}

export type AppConnection = { id: string; actor_id: string; client_id: string; created_at: string; last_used_at: string | null };

/** Apps that can still get in, oldest first. */
export async function listAppConnections(): Promise<AppConnection[]> {
  const sql = db();
  return sql<AppConnection[]>`
    select g.id, g.actor_id, g.client_id, g.created_at, g.last_used_at from oauth_grants g
    where ${sql.unsafe(LIVE_CONNECTION)}
    order by g.created_at, g.id`;
}

export async function disconnectApp(id: string) {
  await db()`update oauth_grants set revoked_at = now(), ended_by = 'owner' where id = ${id} and revoked_at is null`;
}

export type AppEvent = { id: string; actor_id: string; client_id: string; what: "connected" | "owner" | "newer" | "copied"; at: string; owner: string };
const APP_EVENTS_SHOWN = 10;

/** When each agent's apps were connected and why they were cut off, by agent id. Only for the owner. */
export async function appHistory(): Promise<Map<string, AppEvent[]>> {
  const rows = await db()<AppEvent[]>`
    select id, actor_id, client_id, what, at, (select display_name from actors where kind = 'human') as owner
    from (
      select g.id || e.what as id, g.actor_id, g.client_id, e.what, e.at, row_number() over (partition by g.actor_id order by e.at desc) as nth
      from oauth_grants g cross join lateral (values ('connected', g.code_used_at), (g.ended_by, g.revoked_at)) e (what, at)
      where g.code_used_at is not null and e.what is not null
    ) newest
    where nth <= ${APP_EVENTS_SHOWN}
    order by at desc`;
  return Map.groupBy(rows, (r) => r.actor_id);
}

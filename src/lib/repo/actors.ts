import { OWNER_TZ, todayInOwnerTz } from "../dates";
import { db, tx } from "../db";
import { issueKey } from "./auth";
import { NotFoundError, ValidationError } from "./errors";
import type { Activity, Actor } from "./types";

const ACTOR_COLS = "id, kind, handle, display_name, trigger_mode, active";

export async function getOwner(): Promise<Actor> {
  const sql = db();
  const [found] = await sql<Actor[]>`select ${sql.unsafe(ACTOR_COLS)} from actors where kind = 'human'`;
  if (found) return found;
  const name = process.env.OWNER_NAME || "Tyler";
  const handle = name.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32) || "me";
  const [created] = await sql<Actor[]>`
    insert into actors (kind, handle, display_name) values ('human', ${handle}, ${name})
    on conflict do nothing
    returning ${sql.unsafe(ACTOR_COLS)}`;
  if (created) return created;
  const [again] = await sql<Actor[]>`select ${sql.unsafe(ACTOR_COLS)} from actors where kind = 'human'`;
  return again;
}

export type AgentSettings = Actor & {
  posts_per_hour: number;
  triggers_per_hour: number;
  webhook_url: string | null;
  routine_url: string | null;
  /** The token itself is never read back. */
  has_routine_token: boolean;
  paused: boolean;
  last_inbox_at: string | null;
  key_prefix: string | null;
  /** The last day the key works, in the owner's time zone. Null if it has no end. */
  key_last_day: string | null;
  key_expired: boolean;
  last_used_at: string | null;
  /** The newest webhook or routine start that was sent, or is about to be. Cancelled means a try failed and the mention needed no other. */
  last_delivery: { status: "pending" | "delivered" | "failed" | "cancelled"; error: string | null; at: string; run_url: string | null } | null;
};

export async function listAgents(): Promise<AgentSettings[]> {
  const sql = db();
  return sql<AgentSettings[]>`
    select a.id, a.kind, a.handle, a.display_name, a.trigger_mode, a.active, a.posts_per_hour, a.triggers_per_hour,
      a.webhook_url, a.routine_url, a.routine_token is not null as has_routine_token, a.paused, a.last_inbox_at, k.prefix as key_prefix, k.key_last_day, coalesce(k.key_expired, false) as key_expired, k.last_used_at, w.last_delivery
    from actors a
    left join lateral (
      select prefix, last_used_at, coalesce(expires_at <= now(), false) as key_expired,
        to_char(expires_at at time zone ${OWNER_TZ} - interval '1 minute', 'YYYY-MM-DD') as key_last_day
      from api_keys where actor_id = a.id and revoked_at is null
      order by created_at desc limit 1
    ) k on true
    left join lateral (
      select json_build_object('status', d.status, 'error', d.last_error, 'run_url', d.run_url, 'at', coalesce(d.last_attempt_at, d.finished_at, d.created_at)) as last_delivery
      from mentions n join webhook_deliveries d on d.mention_id = n.id
      where n.actor_id = a.id and (d.status <> 'cancelled' or d.attempts > 0)
      order by n.created_at desc limit 1
    ) w on true
    where a.kind = 'agent'
    order by a.display_name`;
}

/** Creates an agent and returns its API key. The key is only ever shown this once. */
export async function createAgent(owner: Actor, handle: string, displayName: string): Promise<{ agent: Actor; key: string }> {
  return tx("web", async (sql) => {
    const [exists] = await sql`select 1 from actors where handle = ${handle}`;
    if (exists) throw new ValidationError(`@${handle} already exists`);
    const [agent] = await sql<Actor[]>`
      insert into actors (kind, handle, display_name) values ('agent', ${handle}, ${displayName})
      returning ${sql.unsafe(ACTOR_COLS)}`;
    const key = await issueKey(sql, agent.id, handle, owner);
    return { agent, key };
  });
}

export async function rotateAgentKey(owner: Actor, agentId: string): Promise<string> {
  return tx("web", async (sql) => {
    const [agent] = await sql<Actor[]>`select ${sql.unsafe(ACTOR_COLS)} from actors where id = ${agentId} and kind = 'agent'`;
    if (!agent) throw new NotFoundError("agent not found");
    return issueKey(sql, agent.id, agent.handle, owner);
  });
}

export async function revokeAgentKeys(owner: Actor, agentId: string) {
  await tx("web", (sql) => sql`update api_keys set revoked_at = now(), updated_by = ${owner.id} where actor_id = ${agentId} and revoked_at is null`);
}

/** The key works through the end of this day (YYYY-MM-DD) in the owner's time zone, or for good with null. */
export async function setAgentKeyExpiry(owner: Actor, agentId: string, lastDay: string | null) {
  if (lastDay && lastDay < todayInOwnerTz()) throw new ValidationError("Pick today or a later day. To stop a key right now, revoke it");
  const rows = await tx("web", (sql) => sql`
    update api_keys set updated_by = ${owner.id}, expires_at = (${lastDay}::date + 1)::timestamp at time zone ${OWNER_TZ}
    where actor_id = ${agentId} and revoked_at is null returning id`);
  if (!rows.length) throw new ValidationError("This agent has no active key. Make a new one first");
}

export type KeyEvent = Pick<Activity, "id" | "action" | "changes" | "created_at" | "actor">;
const KEY_EVENTS_SHOWN = 10;

/** What happened to each agent's keys, newest first, by agent id. Only for the owner. */
export async function agentKeyHistory(): Promise<Map<string, KeyEvent[]>> {
  const rows = await db()<(KeyEvent & { agent_id: string })[]>`
    select g.id::int as id, g.agent_id, g.action, g.changes, g.created_at,
      json_build_object('handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as actor
    from (
      select *, row_number() over (partition by agent_id order by id desc) as nth from agent_key_events
    ) g join actors a on a.id = g.actor_id
    where g.nth <= ${KEY_EVENTS_SHOWN}
    order by g.id desc`;
  return Map.groupBy(rows, (r) => r.agent_id);
}

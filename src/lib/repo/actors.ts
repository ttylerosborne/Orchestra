import { db, tx } from "../db";
import { issueKey } from "./auth";
import { NotFoundError, ValidationError } from "./errors";
import type { Actor } from "./types";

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
  paused: boolean;
  last_inbox_at: string | null;
  key_prefix: string | null;
  last_used_at: string | null;
  /** The newest webhook that was sent, or is about to be. Cancelled means a try failed and the mention needed no other. For a pending one, at is the next try. */
  last_delivery: { status: "pending" | "delivered" | "failed" | "cancelled"; error: string | null; at: string } | null;
};

export async function listAgents(): Promise<AgentSettings[]> {
  const sql = db();
  return sql<AgentSettings[]>`
    select a.id, a.kind, a.handle, a.display_name, a.trigger_mode, a.active, a.posts_per_hour, a.triggers_per_hour,
      a.webhook_url, a.paused, a.last_inbox_at, k.prefix as key_prefix, k.last_used_at, w.last_delivery
    from actors a
    left join lateral (
      select prefix, last_used_at from api_keys where actor_id = a.id and revoked_at is null
      order by created_at desc limit 1
    ) k on true
    left join lateral (
      select json_build_object('status', d.status, 'error', d.last_error, 'at', coalesce(d.finished_at, d.next_attempt_at)) as last_delivery
      from mentions n join webhook_deliveries d on d.mention_id = n.id
      where n.actor_id = a.id and (d.status <> 'cancelled' or d.attempts > 0)
      order by n.created_at desc limit 1
    ) w on true
    where a.kind = 'agent'
    order by a.display_name`;
}

/** Creates an agent and returns its API key. The key is only ever shown this once. */
export async function createAgent(handle: string, displayName: string): Promise<{ agent: Actor; key: string }> {
  return tx("web", async (sql) => {
    const [exists] = await sql`select 1 from actors where handle = ${handle}`;
    if (exists) throw new ValidationError(`@${handle} already exists`);
    const [agent] = await sql<Actor[]>`
      insert into actors (kind, handle, display_name) values ('agent', ${handle}, ${displayName})
      returning ${sql.unsafe(ACTOR_COLS)}`;
    const key = await issueKey(sql, agent.id, handle);
    return { agent, key };
  });
}

export async function rotateAgentKey(agentId: string): Promise<string> {
  return tx("web", async (sql) => {
    const [agent] = await sql<Actor[]>`select ${sql.unsafe(ACTOR_COLS)} from actors where id = ${agentId} and kind = 'agent'`;
    if (!agent) throw new NotFoundError("agent not found");
    return issueKey(sql, agent.id, agent.handle);
  });
}

export async function revokeAgentKeys(agentId: string) {
  await db()`update api_keys set revoked_at = now() where actor_id = ${agentId} and revoked_at is null`;
}

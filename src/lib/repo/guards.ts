// Guard rails for agents: the hop limit, the hourly limits, and the switch that pauses every trigger.
import { after } from "next/server";
import type postgres from "postgres";
import { db, tx } from "../db";
import type { AgentLimits } from "../schemas";
import { NotFoundError, RateLimitError } from "./errors";
import type { Actor } from "./types";
import { deliverDueWebhooks } from "./webhooks";

/** A chain of agents mentioning each other triggers this many times, then stops until Tyler steps in. */
export const MAX_HOPS = 3;

type Sql = postgres.Sql | postgres.TransactionSql;
type Limited = { id: string; posts_per_hour: number; triggers_per_hour: number };

/**
 * Locks the author and the agents it mentions until the transaction ends, so posts made at the same moment
 * are counted one after the other. Always in the same order, so two posts can't wait for each other.
 */
export async function lockAgents(sql: postgres.TransactionSql, ids: string[]): Promise<Map<string, Limited>> {
  const rows = await sql<Limited[]>`
    select id, posts_per_hour, triggers_per_hour from actors
    where kind = 'agent' and id in ${sql(ids)} order by id for no key update`;
  return new Map(rows.map((a) => [a.id, a]));
}

/** Refuses a post from an agent that has used up its hour. */
export async function checkPostLimit(sql: postgres.TransactionSql, agent: Limited) {
  // The post that has to become an hour old before there is room again.
  const [blocking] = await sql<{ wait: number }[]>`
    select ceil(extract(epoch from created_at + interval '1 hour' - now()))::int as wait from messages
    where author_id = ${agent.id} and created_at > now() - interval '1 hour'
    order by created_at desc offset ${agent.posts_per_hour - 1} limit 1`;
  if (!blocking) return;
  const minutes = Math.ceil(blocking.wait / 60);
  throw new RateLimitError(
    `You can post ${agent.posts_per_hour} messages an hour and have used them all. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
    Math.max(blocking.wait, 1),
  );
}

/**
 * How many agent posts in a row led to this one. Counts from the newest thing the author can be reacting to: the
 * message it answers, or the last one that triggered it. So a new post, or a reply to an old message, doesn't start over.
 */
export async function hopsFor(sql: postgres.TransactionSql, author: Actor, parentId: string | null): Promise<number> {
  if (author.kind === "human") return 0;
  const [latest] = await sql<{ hop_count: number }[]>`
    select m.hop_count from messages m
    where m.id = ${parentId}
      or m.id = (
        select n.message_id from mentions n
        where n.actor_id = ${author.id} and n.held_at is null and n.created_at > now() - interval '1 hour'
        order by n.created_at desc limit 1
      )
    order by m.created_at desc limit 1`;
  return (latest?.hop_count ?? 0) + 1;
}

/** Why a mention must not trigger this agent, in words for the feed, or null if it may. */
export async function reasonToHold(sql: postgres.TransactionSql, agent: Limited, author: Actor, hops: number): Promise<string | null> {
  if (await agentsPaused(sql)) return "all agents are paused";
  if (author.kind === "human") return null;
  if (hops > MAX_HOPS) return `stopped after ${MAX_HOPS} agent messages in a row`;
  const [{ count }] = await sql<{ count: number }[]>`
    select count(*)::int as count from mentions
    where actor_id = ${agent.id} and held_at is null and created_at > now() - interval '1 hour'`;
  return count >= agent.triggers_per_hour ? `over the limit of ${agent.triggers_per_hour} triggers an hour` : null;
}

export async function agentsPaused(sql: Sql = db()): Promise<boolean> {
  const [row] = await sql<{ value: string }[]>`select value from server_settings where name = 'agents_paused'`;
  return row?.value === "true";
}

/** The switch in Settings. While it is on, new mentions are held and webhooks that are waiting stay waiting. */
export async function setAgentsPaused(paused: boolean) {
  await tx("web", (sql) => sql`
    insert into server_settings (name, value) values ('agents_paused', ${String(paused)})
    on conflict (name) do update set value = excluded.value, updated_at = now()`);
  if (!paused) after(() => deliverDueWebhooks());
}

export async function setAgentLimits(agentId: string, limits: AgentLimits) {
  const rows = await tx("web", (sql) => sql`
    update actors set posts_per_hour = ${limits.posts_per_hour}, triggers_per_hour = ${limits.triggers_per_hour}
    where id = ${agentId} and kind = 'agent' returning id`);
  if (!rows.length) throw new NotFoundError("agent not found");
}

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

export type Chain = { hops: number; owner_at: string | null };

/**
 * How many agent posts in a row led to this one, and when Tyler last spoke in that chain.
 *
 * The first reply to a message that mentioned the author continues exactly that chain. Any other post could be an answer
 * to something else, so it counts from the longest chain that mentioned the author in the last day and that it hasn't
 * passed on yet. That way a new post, or a reply to an old message, doesn't start over.
 * A mention from Tyler clears what came before it, for the agent he mentions and for the ones that agent goes on to mention.
 */
export async function chainFor(sql: postgres.TransactionSql, author: Actor, parentId: string | null): Promise<Chain> {
  if (author.kind === "human") return { hops: 0, owner_at: null };
  const [chain] = await sql<Chain[]>`
    with triggers as (
      select m.id, m.hop_count, m.created_at, case m.hop_count when 0 then m.created_at else m.owner_at end as owner_at,
        -- Answered with a mention of another agent, so the chain went on from there.
        exists (
          select 1 from messages r join mentions rn on rn.message_id = r.id join actors ra on ra.id = rn.actor_id
          where r.reply_to_id = m.id and r.author_id = ${author.id} and ra.kind = 'agent'
        ) as passed_on
      -- Held ones too: the author can see those in the feed.
      from mentions n join messages m on m.id = n.message_id
      where n.actor_id = ${author.id} and n.created_at > now() - interval '1 day'
    ),
    cleared as (select max(owner_at) as at from triggers),
    parent as (
      select m.hop_count, case m.hop_count when 0 then m.created_at else m.owner_at end as owner_at,
        exists (select 1 from triggers t where t.id = m.id and not t.passed_on) as answers_trigger
      from messages m, cleared where m.id = ${parentId} and (cleared.at is null or m.created_at >= cleared.at)
    )
    select 1 + case
        when (select answers_trigger from parent) then (select hop_count from parent)
        else greatest(
          (select hop_count from parent),
          (select max(t.hop_count) from triggers t where not t.passed_on and (cleared.at is null or t.created_at >= cleared.at)),
          0
        )
      end as hops,
      case when (select answers_trigger from parent) then (select owner_at from parent)
        else greatest((select owner_at from parent), cleared.at) end::text as owner_at
    from cleared`;
  return chain;
}

/** Why a mention must not trigger this agent, in words for the feed, or null if it may. */
export async function reasonToHold(sql: postgres.TransactionSql, agent: Limited, author: Actor, hops: number): Promise<string | null> {
  if (await agentsPaused(sql)) return "all agents are paused";
  if (author.kind === "human") return null;
  if (hops > MAX_HOPS) return `stopped after ${MAX_HOPS} agent messages in a row`;
  const [{ count }] = await sql<{ count: number }[]>`
    select count(*)::int as count from mentions n join actors a on a.id = n.created_by
    where n.actor_id = ${agent.id} and a.kind = 'agent' and n.held_at is null and n.created_at > now() - interval '1 hour'`;
  return count >= agent.triggers_per_hour ? `over the limit of ${agent.triggers_per_hour} triggers an hour` : null;
}

export async function agentsPaused(sql: Sql = db()): Promise<boolean> {
  const [row] = await sql<{ value: string }[]>`select value from server_settings where name = 'agents_paused'`;
  return row?.value === "true";
}

/** The switch in Settings. While it is on, new mentions are held, webhooks that are waiting stay waiting, and inboxes show nothing to do. */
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

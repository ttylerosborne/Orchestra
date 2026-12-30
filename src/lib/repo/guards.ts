// Guard rails for agents: the hop limit, the hourly limits, and the switch that pauses every trigger.
import { after } from "next/server";
import type postgres from "postgres";
import { db, tx } from "../db";
import type { AgentLimits } from "../schemas";
import { NotFoundError, RateLimitError } from "./errors";
import type { Actor } from "./types";
import { deliverDueWebhooks } from "./webhooks";

/** How many agent replies in a row can trigger, and how often two agents can trigger each other in an hour. Tyler mentioning one starts over. */
export const MAX_HOPS = 3;

type Sql = postgres.Sql | postgres.TransactionSql;
type Limited = { id: string; handle: string; paused: boolean; posts_per_hour: number; triggers_per_hour: number };

/**
 * Locks the author and the agents it mentions until the transaction ends, so posts made at the same moment
 * are counted one after the other. Always in the same order, so two posts can't wait for each other.
 */
export async function lockAgents(sql: postgres.TransactionSql, ids: string[]): Promise<Map<string, Limited>> {
  const rows = await sql<Limited[]>`
    select id, handle, paused, posts_per_hour, triggers_per_hour from actors
    where kind = 'agent' and id in ${sql(ids)} order by id for no key update`;
  return new Map(rows.map((a) => [a.id, a]));
}

/** Whether what this agent writes must reach nobody's phone or webhook, because Tyler paused it or all of them. */
export const isPaused = async (sql: postgres.TransactionSql, agent: Limited | undefined): Promise<boolean> => !!agent?.paused || (await agentsPaused(sql));

const refuse = (used: string, wait: number) => {
  const minutes = Math.ceil(wait / 60);
  return new RateLimitError(`${used} an hour and have used them all. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`, Math.max(wait, 1));
};

/** Each question can buzz Tyler's phone, so this is far below what an agent may post. */
export const REQUESTS_PER_HOUR = 10;

/** Refuses a question from an agent that has used up its hour. Ones it took back count too, or asking and taking back would never end. */
export async function checkAskLimit(sql: postgres.TransactionSql, agentId: string) {
  const [blocking] = await sql<{ wait: number }[]>`
    select least(ceil(extract(epoch from created_at + interval '1 hour' - now())), 3600)::int as wait from requests
    where asked_by = ${agentId} and created_at > now() - interval '1 hour'
    order by created_at desc offset ${REQUESTS_PER_HOUR - 1} limit 1`;
  if (blocking) throw refuse(`You can ask ${REQUESTS_PER_HOUR} questions`, blocking.wait);
}

/** Refuses a post from an agent that has used up its hour. */
export async function checkPostLimit(sql: postgres.TransactionSql, agent: Limited) {
  // The post that has to become an hour old before there is room again.
  const [blocking] = await sql<{ wait: number }[]>`
    select least(ceil(extract(epoch from created_at + interval '1 hour' - now())), 3600)::int as wait from messages
    where author_id = ${agent.id} and created_at > now() - interval '1 hour'
    order by created_at desc offset ${agent.posts_per_hour - 1} limit 1`;
  if (blocking) throw refuse(`You can post ${agent.posts_per_hour} messages`, blocking.wait);
}

/** When Tyler last mentioned one of these agents. What came before that no longer counts against them. */
const lastFromTyler = (sql: postgres.TransactionSql, ids: string[]) => sql`(
  select coalesce(max(n.created_at), '-infinity') from mentions n join actors a on a.id = n.created_by
  where n.actor_id in ${sql(ids)} and a.kind = 'human'
)`;

/**
 * How many agent messages in a row led to this one, following the replies. An agent adding to its own message is still
 * on the same step, until that message mentions another agent. Starts over if Tyler has mentioned the author, or whoever
 * it answers, since the message it answers.
 */
export async function hopsFor(sql: postgres.TransactionSql, author: Actor, parentId: string | null): Promise<number> {
  if (author.kind === "human") return 0;
  if (!parentId) return 1;
  const [parent] = await sql<{ hop_count: number; reset: boolean; is_note: boolean }[]>`
    select m.hop_count,
      exists (
        select 1 from mentions n join actors a on a.id = n.created_by
        where n.actor_id in (${author.id}, m.author_id) and a.kind = 'human' and n.created_at > m.created_at
      ) as reset,
      m.author_id = ${author.id} and not exists (
        select 1 from mentions n join actors a on a.id = n.actor_id where n.message_id = m.id and a.kind = 'agent'
      ) as is_note
    from messages m where m.id = ${parentId}`;
  if (!parent || parent.reset) return 1;
  return parent.is_note ? parent.hop_count : parent.hop_count + 1;
}

/** Why a mention must not trigger this agent, in words for the feed, or null if it may. */
export async function reasonToHold(sql: postgres.TransactionSql, agent: Limited, author: Actor, hops: number): Promise<string | null> {
  if (await agentsPaused(sql)) return "all agents are paused";
  if (agent.paused) return `@${agent.handle} is paused`;
  if (author.kind === "human") return null;
  if (hops > MAX_HOPS) return `stopped after ${MAX_HOPS} agent messages in a row`;

  // Agents can also keep each other busy without replying, by posting new messages. Which message such a post answers
  // is a guess, so this counts how often either one woke the other instead.
  const [pair] = await sql<{ count: number }[]>`
    select count(*)::int as count from mentions
    where ((actor_id = ${agent.id} and created_by = ${author.id}) or (actor_id = ${author.id} and created_by = ${agent.id}))
      and held_at is null and created_at > now() - interval '1 hour' and created_at >= ${lastFromTyler(sql, [agent.id, author.id])}`;
  if (pair.count >= MAX_HOPS) return `over the limit of ${MAX_HOPS} an hour between @${author.handle} and @${agent.handle}`;

  const [all] = await sql<{ count: number }[]>`
    select count(*)::int as count from mentions n join actors a on a.id = n.created_by
    where n.actor_id = ${agent.id} and a.kind = 'agent' and n.held_at is null and n.created_at > now() - interval '1 hour'`;
  return all.count >= agent.triggers_per_hour ? `over the limit of ${agent.triggers_per_hour} triggers an hour` : null;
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

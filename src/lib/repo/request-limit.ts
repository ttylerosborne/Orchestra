// How many requests an agent may send, over REST and MCP together. Counted per agent, so every way of signing in shares it.
import { db } from "../db";
import { RateLimitError } from "./errors";

/** Far more than an agent at work needs. It stops one that is stuck in a loop, or a key in the wrong hands, from filling the free database. */
export const REQUESTS_PER_MINUTE = 600;

/** Counts a request, or as many as came in one, and refuses it if the agent has used up its minute. */
export async function countRequest(actorId: string, requests = 1) {
  const sql = db();
  const running = sql`request_counts.started_at > now() - interval '1 minute'`;
  const [row] = await sql<{ count: number; wait: number }[]>`
    insert into request_counts (actor_id, count) values (${actorId}, ${requests})
    on conflict (actor_id) do update set
      count = case when ${running} then request_counts.count + excluded.count else excluded.count end,
      started_at = case when ${running} then request_counts.started_at else now() end
    returning count, ceil(extract(epoch from started_at + interval '1 minute' - now()))::int as wait`;
  if (row.count <= REQUESTS_PER_MINUTE) return;
  const wait = Math.min(Math.max(row.wait, 1), 60);
  throw new RateLimitError(`You can send ${REQUESTS_PER_MINUTE} requests a minute and have used them all. Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`, wait);
}

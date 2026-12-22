// Sends mentions to agents in webhook mode, and retries the ones that fail.
import { after } from "next/server";
import type postgres from "postgres";
import { db, tx } from "../db";
import { taskRefs } from "../feed-refs";
import { safeEqual } from "../session";
import { siteUrl } from "../site-url";
import { retryDelay, sendWebhook, type SendResult } from "../webhook-send";
import { messagesById } from "./messages";
import type { Message, Task } from "./types";

const BATCH = 10;
/** Stop starting new batches after this long, well inside the time Vercel gives a request. */
const RUN_FOR_MS = 40_000;

/** An agent (actors a) that takes webhooks. Without a live key it couldn't answer, and revoking its key has to cut it off. */
const TAKES_WEBHOOKS = `(
  a.active and a.trigger_mode = 'webhook' and a.webhook_url is not null and a.webhook_secret is not null
  and exists (select 1 from api_keys k where k.actor_id = a.id and k.revoked_at is null)
)`;

type Due = { id: string; attempts: number; mention_id: string; message_id: string; created_at: Date; url: string; secret: string };

/** Queues a delivery for each agent in webhook mode that this message mentions, and starts it once the response is out. */
export async function queueWebhooks(sql: postgres.TransactionSql, messageId: string) {
  const queued = await sql`
    insert into webhook_deliveries (mention_id)
    select n.id from mentions n join actors a on a.id = n.actor_id
    where n.message_id = ${messageId} and ${sql.unsafe(TAKES_WEBHOOKS)}
    returning id`;
  // Best effort. If the server stops first, the every-minute job picks it up.
  if (queued.length) after(() => deliverDueWebhooks());
}

async function claimDue(): Promise<Due[]> {
  return tx("system", async (sql) => {
    await sql`
      update webhook_deliveries d set status = 'cancelled', finished_at = now()
      from mentions n join actors a on a.id = n.actor_id
      where n.id = d.mention_id and d.status = 'pending' and d.next_attempt_at <= now()
        and (n.status <> 'pending' or not ${sql.unsafe(TAKES_WEBHOOKS)})`;
    return sql<Due[]>`
      with due as (
        select id from webhook_deliveries where status = 'pending' and next_attempt_at <= now()
        order by next_attempt_at limit ${BATCH} for update skip locked
      )
      update webhook_deliveries d set attempts = d.attempts + 1, next_attempt_at = now() + interval '1 minute'
      from due, mentions n join actors a on a.id = n.actor_id
      where d.id = due.id and n.id = d.mention_id
      returning d.id, d.attempts, d.mention_id, n.message_id, n.created_at, a.webhook_url as url, a.webhook_secret as secret`;
  });
}

async function tasksNamedIn(message: Message) {
  const numbers = taskRefs(message.body_md);
  if (!numbers.length) return [];
  const rows = await db()<Pick<Task, "id" | "number" | "title" | "status">[]>`
    select id, number::int as number, title, status from tasks where deleted_at is null and number in ${db()(numbers)} order by number`;
  return rows.map((t) => ({ ...t, url: `${siteUrl()}/tasks/${t.number}` }));
}

async function payloadFor(due: Due) {
  const message = (await messagesById([due.message_id])).get(due.message_id)!;
  const replyTo = message.reply_to_id ? (await messagesById([message.reply_to_id])).get(message.reply_to_id)! : null;
  return {
    type: "mention.created",
    timestamp: due.created_at,
    data: {
      mention_id: due.mention_id,
      url: `${siteUrl()}/feed#m-${message.id}`,
      message,
      reply_to: replyTo,
      tasks: await tasksNamedIn(message),
    },
  };
}

async function record(due: Due, result: SendResult) {
  const wait = result.ok ? null : retryDelay(due.attempts);
  const status = result.ok ? "delivered" : wait === null ? "failed" : "pending";
  await tx("system", async (sql) => {
    await sql`
      update webhook_deliveries set status = ${status}, response_status = ${result.status}, last_error = ${result.error},
        next_attempt_at = now() + make_interval(secs => ${wait ?? 0}), finished_at = ${status === "pending" ? null : sql`now()`}
      where id = ${due.id}`;
    // A quick agent can answer before its receiver returns, so only a pending mention changes status.
    await sql`
      update mentions set attempts = ${due.attempts}, last_error = ${result.error},
        delivered_at = ${result.ok ? sql`now()` : null},
        status = case when status = 'pending' then ${status} else status end
      where id = ${due.mention_id}`;
  });
}

/** Sends everything that is due, in parallel batches. Safe to run twice at once: a delivery is only claimed by one. */
export async function deliverDueWebhooks(): Promise<{ delivered: number; failed: number }> {
  const stopAt = Date.now() + RUN_FOR_MS;
  const count = { delivered: 0, failed: 0 };
  while (Date.now() < stopAt) {
    const batch = await claimDue();
    if (!batch.length) break;
    await Promise.all(
      batch.map(async (due) => {
        try {
          const result = await sendWebhook({ url: due.url, secret: due.secret, id: due.id }, await payloadFor(due));
          await record(due, result);
          count[result.ok ? "delivered" : "failed"] += 1;
        } catch (e) {
          // Our own error, not the receiver's. The others still finish, and this one is due again in a minute.
          console.error("webhook delivery", due.id, e);
          count.failed += 1;
        }
      }),
    );
  }
  return count;
}

/** Whether this is the key the every-minute job signs in with. scripts/schedule.mjs makes it. */
export async function isCronKey(key: string): Promise<boolean> {
  const [row] = await db()<{ value: string }[]>`select value from server_settings where name = 'cron_key'`;
  return !!row && safeEqual(key, row.value);
}

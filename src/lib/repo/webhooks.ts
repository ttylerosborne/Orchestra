// Sends mentions to agents in webhook mode, starts the routine of agents in routine mode, and retries the ones that fail.
import { after } from "next/server";
import type postgres from "postgres";
import { db, tx } from "../db";
import { parseRefs } from "../refs";
import { safeEqual } from "../session";
import { siteUrl } from "../site-url";
import { routineText, startRoutine } from "../routine-send";
import { MAX_ATTEMPTS, retryDelay, sendWebhook, type SendResult } from "../webhook-send";
import { logError } from "./error-log";
import { agentsPaused } from "./guards";
import { messagesById } from "./messages";
import { notifyOf } from "./notifications";
import { LIVE_CONNECTION } from "./oauth";
import type { Message, Task } from "./types";

const BATCH = 10;
/** How a fault of ours, not the receiver's, shows in the error log. */
const FAULT = { source: "system", route: "Webhook delivery", actor: null } as const;
const UNRECORDED = "Orchestra could not finish sending this";
/** Stop starting new batches after this long, well inside the time Vercel gives a request. */
const RUN_FOR_MS = 35_000;

/** An agent (actors a) that is woken by Orchestra, by webhook or by routine. Without a live key it couldn't answer, and revoking its key has to cut it off.
 * A routine works through Claude's connector, which may have signed in instead of using the key. */
const TAKES_WEBHOOKS = `(
  a.active and (
    (a.trigger_mode = 'webhook' and a.webhook_url is not null and a.webhook_secret is not null)
    or (a.trigger_mode = 'routine' and a.routine_url is not null and a.routine_token is not null)
  )
  and (
    exists (select 1 from api_keys k where k.actor_id = a.id and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()))
    or (a.trigger_mode = 'routine' and exists (select 1 from oauth_grants g where g.actor_id = a.id and g.client_id = 'claude' and ${LIVE_CONNECTION}))
  )
)`;

type Due = { id: string; attempts: number; mention_id: string; message_id: string; created_at: Date } & (
  | { mode: "webhook"; url: string; secret: string }
  | { mode: "routine"; url: string; token: string }
);

/** Queues a delivery for each agent this message mentions that Orchestra wakes, and starts it once the response is out. */
export async function queueWebhooks(sql: postgres.TransactionSql, messageId: string) {
  const queued = await sql`
    insert into webhook_deliveries (mention_id)
    select n.id from mentions n join actors a on a.id = n.actor_id
    where n.message_id = ${messageId} and n.status = 'pending' and ${sql.unsafe(TAKES_WEBHOOKS)}
    returning id`;
  // Best effort. If the server stops first, the every-minute job picks it up.
  if (queued.length) after(() => deliverDueWebhooks());
}

async function claimDue(): Promise<Due[]> {
  return tx("system", async (sql) => {
    if (await agentsPaused(sql)) return [];
    await sql`
      update webhook_deliveries d set status = 'cancelled', finished_at = now()
      from mentions n join actors a on a.id = n.actor_id
      where n.id = d.mention_id and d.status = 'pending' and d.next_attempt_at <= now()
        and (n.status <> 'pending' or not ${sql.unsafe(TAKES_WEBHOOKS)})`;
    return sql<Due[]>`
      with due as (
        -- Checked again here, because a key can be revoked between the two statements.
        select d.id from webhook_deliveries d join mentions n on n.id = d.mention_id join actors a on a.id = n.actor_id
          join actors author on author.id = n.created_by
        where d.status = 'pending' and d.next_attempt_at <= now() and d.attempts < ${MAX_ATTEMPTS}
          and n.status = 'pending' and ${sql.unsafe(TAKES_WEBHOOKS)} and not a.paused and not author.paused -- waits until Tyler resumes them
        order by d.next_attempt_at limit ${BATCH} for update of d skip locked
      )
      update webhook_deliveries d set attempts = d.attempts + 1, next_attempt_at = now() + interval '1 minute'
      from due, mentions n join actors a on a.id = n.actor_id
      where d.id = due.id and n.id = d.mention_id
      returning d.id, d.attempts, d.mention_id, n.message_id, n.created_at, a.trigger_mode as mode,
        case a.trigger_mode when 'routine' then a.routine_url else a.webhook_url end as url, a.webhook_secret as secret, a.routine_token as token`;
  });
}

async function tasksNamedIn(message: Message) {
  const numbers = parseRefs(message.body_md).filter((r) => r.type === "task").map((r) => Number(r.value));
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

async function send(due: Due): Promise<SendResult> {
  if (due.mode === "routine") return startRoutine(due, routineText({ mentionId: due.mention_id, messageId: due.message_id }));
  return sendWebhook({ url: due.url, secret: due.secret, id: due.id }, await payloadFor(due));
}

async function record(due: Due, result: SendResult) {
  const wait = result.ok || result.final ? null : retryDelay(due.attempts);
  const status = result.ok ? "delivered" : wait === null ? "failed" : "pending";
  await tx("system", async (sql) => {
    await sql`
      update webhook_deliveries set status = ${status}, response_status = ${result.status}, last_error = ${result.error}, last_attempt_at = now(), run_url = ${result.run_url ?? null},
        next_attempt_at = now() + make_interval(secs => ${wait ?? 0}), finished_at = ${status === "pending" ? null : sql`now()`}
      where id = ${due.id}`;
    // A quick agent can answer before its receiver returns, so only a pending mention changes status.
    // History needs someone, and via = system says it wasn't them: whoever wrote the mention caused the delivery.
    const [mention] = await sql<{ status: string }[]>`
      update mentions set updated_by = created_by, attempts = ${due.attempts}, last_error = ${result.error},
        delivered_at = ${result.ok ? sql`now()` : null},
        status = case when status = 'pending' then ${status} else status end
      where id = ${due.mention_id} returning status`;
    if (mention.status === "failed") await notifyOf(sql, "failed", due.mention_id);
  });
}

/** Closes deliveries that used every attempt without the last one being recorded, because of a crash or an error of ours. */
async function giveUp() {
  const stuck = await db()<{ id: string; mention_id: string; attempts: number }[]>`
    update webhook_deliveries set status = 'failed', finished_at = now(), last_error = coalesce(last_error, ${UNRECORDED})
    where status = 'pending' and next_attempt_at <= now() and attempts >= ${MAX_ATTEMPTS}
    returning id, mention_id, attempts`;
  for (const { id, mention_id, attempts } of stuck) {
    try {
      await tx("system", async (sql) => {
        const closed = await sql`
          update mentions set updated_by = created_by, status = 'failed', attempts = ${attempts}, last_error = coalesce(last_error, ${UNRECORDED})
          where id = ${mention_id} and status = 'pending' returning id`;
        if (closed.length) await notifyOf(sql, "failed", mention_id);
      });
    } catch (e) {
      console.error("webhook delivery", id, e);
      await logError(e, FAULT);
    }
  }
}

/** Sends everything that is due, in parallel batches. Safe to run twice at once: a delivery is only claimed by one. */
export async function deliverDueWebhooks(): Promise<{ delivered: number; failed: number }> {
  const stopAt = Date.now() + RUN_FOR_MS;
  const count = { delivered: 0, failed: 0 };
  await giveUp();
  while (Date.now() < stopAt) {
    const batch = await claimDue();
    if (!batch.length) break;
    await Promise.all(
      batch.map(async (due) => {
        try {
          const result = await send(due);
          await record(due, result);
          count[result.ok ? "delivered" : "failed"] += 1;
        } catch (e) {
          // Our own error, not the receiver's. The others still finish, and this one is due again in a minute.
          console.error("webhook delivery", due.id, e);
          await logError(e, FAULT);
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

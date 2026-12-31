// How each agent gets triggered: its mode, webhook address and signing secret, Claude routine and its token, a pause, and a test. All of it is Tyler's alone.
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import type postgres from "postgres";
import { db, tx } from "../db";
import type { AgentTrigger, TriggerMode } from "../schemas";
import { siteUrl } from "../site-url";
import { routineText, startRoutine } from "../routine-send";
import { sendWebhook, type SendResult } from "../webhook-send";
import { newWebhookSecret } from "../webhook-signature";
import { NotFoundError, ValidationError } from "./errors";
import { LIVE_CONNECTION } from "./oauth";
import type { Actor } from "./types";
import { deliverDueWebhooks } from "./webhooks";

type Row = { has_key: boolean; has_claude: boolean; handle: string; display_name: string; trigger_mode: TriggerMode; webhook_url: string | null; webhook_secret: string | null; routine_url: string | null; routine_token: string | null };

async function agentRow(sql: postgres.Sql | postgres.TransactionSql, id: string): Promise<Row> {
  const [row] = await sql<Row[]>`
    select handle, display_name, trigger_mode, webhook_url, webhook_secret, routine_url, routine_token,
      active and exists (select 1 from api_keys k where k.actor_id = actors.id and k.revoked_at is null and (k.expires_at is null or k.expires_at > now())) as has_key,
      active and exists (select 1 from oauth_grants g where g.actor_id = actors.id and g.client_id = 'claude' and ${sql.unsafe(LIVE_CONNECTION)}) as has_claude
    from actors where id = ${id} and kind = 'agent'`;
  if (!row) throw new NotFoundError("agent not found");
  return row;
}

/** Saves the mode. The first switch to webhook makes the signing secret. Addresses are kept when the mode changes away. */
export async function setAgentTrigger(id: string, input: AgentTrigger) {
  await tx("web", async (sql) => {
    const saved = await agentRow(sql, id);
    if (input.trigger_mode === "webhook") {
      await sql`
        update actors set trigger_mode = 'webhook', webhook_url = ${input.webhook_url}, webhook_secret = coalesce(webhook_secret, ${newWebhookSecret()})
        where id = ${id}`;
    } else if (input.trigger_mode === "routine") {
      // A token only fits its own routine, so a new address needs a new one.
      const token = input.routine_token ?? (input.routine_url === saved.routine_url ? saved.routine_token : null);
      if (!token) throw new ValidationError("Paste the routine's token too");
      await sql`update actors set trigger_mode = 'routine', routine_url = ${input.routine_url}, routine_token = ${token} where id = ${id}`;
    } else await sql`update actors set trigger_mode = ${input.trigger_mode} where id = ${id}`;
  });
}

export async function getWebhookSecret(id: string): Promise<string> {
  const { webhook_secret } = await agentRow(db(), id);
  if (!webhook_secret) throw new ValidationError("Save the webhook address first");
  return webhook_secret;
}

/** Replaces the secret. Everything sent from now on, retries included, is signed with the new one. */
export async function rotateWebhookSecret(id: string): Promise<string> {
  const secret = newWebhookSecret();
  const rows = await tx("web", (sql) => sql`
    update actors set webhook_secret = ${secret} where id = ${id} and kind = 'agent' and webhook_secret is not null returning id`);
  if (!rows.length) throw new ValidationError("Save the webhook address first");
  return secret;
}

export async function setAgentPaused(id: string, paused: boolean) {
  const rows = await tx("web", (sql) => sql`update actors set paused = ${paused} where id = ${id} and kind = 'agent' returning id`);
  if (!rows.length) throw new NotFoundError("agent not found");
  if (!paused) after(() => deliverDueWebhooks());
}

/** Sends a made-up mention to the saved address, or starts the routine with nothing to do. Nothing is posted, and it isn't retried. */
export async function sendTestTrigger(owner: Actor, id: string): Promise<SendResult & { ms: number }> {
  const agent = await agentRow(db(), id);
  if (agent.trigger_mode === "routine" && agent.routine_url && agent.routine_token) {
    if (!agent.has_key && !agent.has_claude) throw new ValidationError("This agent has no active key and Claude isn't connected, so its routine isn't started. Connect Claude or make a new key first");
    const started = performance.now();
    const result = await startRoutine({ url: agent.routine_url, token: agent.routine_token }, routineText("test"));
    return { ...result, ms: Math.round(performance.now() - started) };
  }
  if (agent.trigger_mode !== "webhook" || !agent.webhook_url || !agent.webhook_secret) throw new ValidationError("Save the webhook address first");
  if (!agent.has_key) throw new ValidationError("This agent has no active key, so it gets no webhooks. Make a new key first");
  const now = new Date();
  const person = ({ id, handle, display_name, kind }: Pick<Actor, "id" | "handle" | "display_name" | "kind">) => ({ id, handle, display_name, kind });
  const messageId = randomUUID();
  const mentionId = randomUUID();
  const payload = {
    type: "mention.test",
    timestamp: now,
    data: {
      mention_id: mentionId,
      url: `${siteUrl()}/feed`,
      message: {
        id: messageId,
        body_md: `@${agent.handle} this is a test from Orchestra. There is nothing to answer.`,
        reply_to_id: null,
        thread_id: null,
        hop_count: 0,
        request_id: null,
        created_at: now,
        author: person(owner),
        mentions: [{ id: mentionId, status: "pending", last_error: null, actor: person({ ...agent, id, kind: "agent" }) }],
      },
      reply_to: null,
      tasks: [],
    },
  };
  const started = performance.now();
  const result = await sendWebhook({ url: agent.webhook_url, secret: agent.webhook_secret, id: randomUUID() }, payload);
  return { ...result, ms: Math.round(performance.now() - started) };
}

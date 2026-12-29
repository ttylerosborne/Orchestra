// Tells Tyler on his own devices when an agent needs him. An event becomes one queued row per device, in the same
// transaction as the event, and goes out once the response is sent. All settings here are Tyler's alone.
import { after } from "next/server";
import type postgres from "postgres";
import { generateVAPIDKeys } from "web-push";
import { db, tx } from "../db";
import { digest, eventFor, plainLine, quietUntil, type PushMessage } from "../notifications";
import { MAX_PUSH_ATTEMPTS, pushRetryDelay, sendPush, type PushResult, type PushTarget, type VapidKeys } from "../push-send";
import { DEFAULT_NOTIFICATIONS, notificationSettingsSchema, type NotificationSettings, type NotifyEvent, type PushDeviceInput } from "../schemas";
import { NotFoundError } from "./errors";
import { messagesById } from "./messages";
import { requestsById } from "./requests";
import { unreadSummary } from "./unread";

const BATCH = 100;
const RUN_FOR_MS = 30_000;
const SETTINGS = "notifications";
const VAPID = "vapid_keys";

type Sql = postgres.Sql | postgres.TransactionSql;
type Due = { id: string; attempts: number; held: boolean; event: NotifyEvent; subject_id: string; device_id: string } & PushTarget;

export type PushDevice = { id: string; label: string; address: string; created_at: string; last_sent_at: string | null; last_error: string | null };

// ---------- settings and devices ----------

export async function getNotificationSettings(sql: Sql = db()): Promise<NotificationSettings> {
  const [row] = await sql<{ value: string }[]>`select value from server_settings where name = ${SETTINGS}`;
  return row ? notificationSettingsSchema.parse(JSON.parse(row.value)) : DEFAULT_NOTIFICATIONS;
}

export async function saveNotificationSettings(settings: NotificationSettings) {
  await tx("web", async (sql) => {
    await sql`
      insert into server_settings (name, value) values (${SETTINGS}, ${JSON.stringify(settings)})
      on conflict (name) do update set value = excluded.value, updated_at = now()`;
    // What waits for the end of the old quiet hours is looked at again, and waits for the new ones if it is still quiet.
    await sql`update push_notifications set next_attempt_at = now() where status = 'pending' and held`;
  });
  after(() => sendDueNotifications());
}

/** Made once, the first time they are needed. Every device is tied to the public one, so they must never change. */
async function vapidKeys(): Promise<VapidKeys> {
  const read = () => db()<{ value: string }[]>`select value from server_settings where name = ${VAPID}`;
  let [row] = await read();
  if (!row) {
    await tx("system", (sql) => sql`
      insert into server_settings (name, value) values (${VAPID}, ${JSON.stringify(generateVAPIDKeys())}) on conflict (name) do nothing`);
    [row] = await read();
  }
  return JSON.parse(row.value);
}

/** A browser needs this to turn notifications on. */
export const pushPublicKey = async (): Promise<string> => (await vapidKeys()).publicKey;

/** The devices that get notifications, oldest first. */
export async function listPushDevices(): Promise<PushDevice[]> {
  return db()<PushDevice[]>`
    select id, label, address, created_at, last_sent_at, last_error from push_devices where removed_at is null order by created_at, id`;
}

export async function addPushDevice({ address, keys, label }: PushDeviceInput) {
  await tx("web", (sql) => sql`
    insert into push_devices (address, keys, label) values (${address}, ${sql.json(keys)}, ${label})
    on conflict (address) do update set keys = excluded.keys, label = excluded.label, last_error = null, removed_at = null`);
}

/** By its id, or by its address when a browser turns itself off. One that is already off is fine. */
export async function removePushDevice(which: { id: string } | { address: string }) {
  await tx("web", (sql) => sql`
    update push_devices set removed_at = now()
    where removed_at is null and ${"id" in which ? sql`id = ${which.id}` : sql`address = ${which.address}`}`);
}

/** Sends straight away, also during quiet hours, and says how it went. */
export async function sendTestNotification(deviceId: string): Promise<PushResult> {
  const [device] = await db()<(PushTarget & { id: string })[]>`
    select id, kind, address, keys from push_devices where id = ${deviceId} and removed_at is null`;
  if (!device) throw new NotFoundError("That device is no longer on");
  const message = { title: "Orchestra", body: "Notifications work on this device.", path: "/settings", tag: "test" };
  const result = await sendPush(device, message, await vapidKeys());
  await tx("system", (sql) => noteResult(sql, deviceId, result));
  return result;
}

// ---------- queueing ----------

async function queue(sql: postgres.TransactionSql, event: NotifyEvent, subjectId: string) {
  const queued = await sql`
    insert into push_notifications (device_id, event, subject_id)
    select id, ${event}, ${subjectId} from push_devices where removed_at is null
    on conflict do nothing returning id`;
  // Best effort. If the server stops first, the every-minute job picks it up.
  if (queued.length) after(() => sendDueNotifications());
}

/** Internal, not re-exported. For a message an agent wrote. */
export async function notifyOfMessage(sql: postgres.TransactionSql, messageId: string, said: { reply: boolean; mention: boolean }) {
  if (!said.reply && !said.mention) return;
  const event = eventFor(said, (await getNotificationSettings(sql)).events);
  if (event) await queue(sql, event, messageId);
}

/** Internal, not re-exported. For a question, or a mention that could not be delivered to an agent. */
export async function notifyOf(sql: postgres.TransactionSql, event: "request" | "failed", subjectId: string) {
  if ((await getNotificationSettings(sql)).events.includes(event)) await queue(sql, event, subjectId);
}

// ---------- sending ----------

/** Still worth a buzz: not read, not answered, not sorted out since. */
const STILL_WAITING = `case n.event
  when 'request' then exists (select 1 from requests r where r.id = n.subject_id and r.status = 'open')
  when 'failed' then exists (select 1 from mentions m where m.id = n.subject_id and m.status = 'failed')
  else exists (select 1 from owner_replies o where o.message_id = n.subject_id and o.read_at is null) end`;

async function claimDue(): Promise<Due[]> {
  return tx("system", async (sql) => {
    const settings = await getNotificationSettings(sql);
    await sql`
      update push_notifications n set status = 'cancelled', finished_at = now() from push_devices d
      where d.id = n.device_id and n.status = 'pending' and n.next_attempt_at <= now()
        and (d.removed_at is not null or not n.event = any(${settings.events}::text[]) or not ${sql.unsafe(STILL_WAITING)})`;
    // Every attempt was used without the last one being recorded, because of a crash or an error of ours.
    await sql`
      update push_notifications set status = 'failed', finished_at = now()
      where status = 'pending' and next_attempt_at <= now() and attempts >= ${MAX_PUSH_ATTEMPTS}`;
    const until = quietUntil(settings);
    if (until) {
      await sql`update push_notifications set held = true, next_attempt_at = ${until} where status = 'pending' and next_attempt_at <= now()`;
      return [];
    }
    return sql<Due[]>`
      with due as (
        select id from push_notifications where status = 'pending' and next_attempt_at <= now()
        order by next_attempt_at, created_at limit ${BATCH} for update skip locked
      )
      update push_notifications n set attempts = n.attempts + 1, next_attempt_at = now() + interval '1 minute'
      from due, push_devices d
      where n.id = due.id and d.id = n.device_id
      returning n.id, n.attempts, n.held, n.event, n.subject_id, n.device_id, d.kind, d.address, d.keys`;
  });
}

/** Reads what each one is about. A subject that is gone is left out. */
async function compose(due: Due[]): Promise<Map<string, PushMessage>> {
  const ids = (...events: NotifyEvent[]) => [...new Set(due.filter((d) => events.includes(d.event)).map((d) => d.subject_id))];
  const failedIds = ids("failed");
  const failed = failedIds.length
    ? await db()<{ id: string; message_id: string; handle: string; actor_id: string }[]>`
        select n.id, n.message_id, a.handle, a.id as actor_id from mentions n join actors a on a.id = n.actor_id where n.id in ${db()(failedIds)}`
    : [];
  const messages = await messagesById([...ids("reply", "mention"), ...failed.map((f) => f.message_id)]);
  const requestIds = ids("request");
  const requests = requestIds.length ? await requestsById(requestIds) : [];

  const said = new Map<string, PushMessage>();
  for (const r of requests) {
    const path = r.about.deleted || r.about.type === "message" ? "/needs-me" : `/${r.about.type}s/${r.about.id}`;
    said.set(r.id, { title: `${r.asked_by.display_name} asks`, body: plainLine(r.question), path, tag: r.id });
  }
  for (const f of failed) {
    const message = messages.get(f.message_id)!;
    // One per agent, because an agent whose server is down fails every time.
    said.set(f.id, { title: `Could not reach @${f.handle}`, body: plainLine(message.body_md), path: `/feed?message=${message.id}`, tag: f.actor_id });
  }
  for (const { event, subject_id } of due) {
    const message = event === "reply" || event === "mention" ? messages.get(subject_id) : undefined;
    if (!message) continue;
    const title = `${message.author.display_name} ${event === "reply" ? "replied" : "mentioned you"}`;
    said.set(subject_id, { title, body: plainLine(message.body_md), path: `/feed?message=${message.id}`, tag: message.thread_id ?? message.id });
  }
  return said;
}

async function noteResult(sql: postgres.TransactionSql, deviceId: string, result: PushResult) {
  await sql`
    update push_devices set last_error = ${result.error}, last_sent_at = ${result.ok ? sql`now()` : sql`last_sent_at`},
      removed_at = ${result.gone ? sql`coalesce(removed_at, now())` : sql`removed_at`}
    where id = ${deviceId}`;
}

async function record(sent: Due[], result: PushResult) {
  await tx("system", async (sql) => {
    await noteResult(sql, sent[0].device_id, result);
    for (const { id, attempts } of sent) {
      const wait = result.ok || result.gone ? null : pushRetryDelay(attempts);
      const status = result.ok ? "sent" : wait === null ? "failed" : "pending";
      await sql`
        update push_notifications set status = ${status}, last_error = ${result.error},
          next_attempt_at = now() + make_interval(secs => ${wait ?? 0}), finished_at = ${status === "pending" ? null : sql`now()`}
        where id = ${id}`;
    }
  });
}

/** What one device gets from this batch: everything on its own, except that what waited out the quiet hours goes as one. */
function parcels(due: Due[]): Due[][] {
  const held = new Map<string, Due[]>();
  const single: Due[][] = [];
  for (const d of due) {
    if (!d.held) single.push([d]);
    else held.set(d.device_id, [...(held.get(d.device_id) ?? []), d]);
  }
  return [...held.values(), ...single];
}

/** Sends everything that is due. Safe to run twice at once: a notification is only claimed by one. */
export async function sendDueNotifications(): Promise<{ sent: number; failed: number }> {
  const stopAt = Date.now() + RUN_FOR_MS;
  const count = { sent: 0, failed: 0 };
  while (Date.now() < stopAt) {
    const due = await claimDue();
    if (!due.length) break;
    const [vapid, said, { count: badge }] = await Promise.all([vapidKeys(), compose(due), unreadSummary()]);
    await Promise.all(
      parcels(due).map(async (parcel) => {
        try {
          const message = parcel.length > 1 ? digest(parcel) : said.get(parcel[0].subject_id);
          if (!message) return;
          const result = await sendPush(parcel[0], { ...message, badge }, vapid);
          await record(parcel, result);
          count[result.ok ? "sent" : "failed"] += 1;
        } catch (e) {
          // Our own error. The others still go out, and this one is due again in a minute.
          console.error("notification", parcel[0].id, e);
          count.failed += 1;
        }
      }),
    );
  }
  return count;
}

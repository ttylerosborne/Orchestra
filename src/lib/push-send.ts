// Gets a notification to one device. Each kind of device has its own sender, and the rest of the
// pipeline doesn't know which: the iPhone app adds an APNs sender to SENDERS and its kind to the table.
import { generateRequestDetails, getVapidHeaders, supportedContentEncodings } from "web-push";
import type { PushMessage } from "./notifications";
import { siteUrl } from "./site-url";

export type DeviceKind = "web_push";
export type PushTarget = { kind: DeviceKind; address: string; keys: { p256dh: string; auth: string } };
export type VapidKeys = { publicKey: string; privateKey: string };
/** gone: the device will never take another one, so stop sending. */
export type PushResult = { ok: boolean; gone: boolean; error: string | null };

type Sender = (target: PushTarget, message: PushMessage, vapid: VapidKeys) => Promise<PushResult>;

const TIMEOUT_MS = 10_000;
/** How long the push service keeps trying a device that is off. */
const TTL_SECONDS = 24 * 3600;
const HOUR = 3600_000;

/** Seconds to wait after each failed attempt. After the attempt that follows the last one, we give up. */
const RETRY_DELAYS = [60, 5 * 60, 30 * 60];
export const MAX_PUSH_ATTEMPTS = RETRY_DELAYS.length + 1;

/** Seconds until the next try, or null when that was the last one. */
export const pushRetryDelay = (attempts: number): number | null => RETRY_DELAYS[attempts - 1] ?? null;

// Apple asks for the same signature to be reused for at least an hour.
const signatures = new Map<string, { value: string; until: number }>();

function authorization(address: string, vapid: VapidKeys): string {
  const audience = new URL(address).origin;
  const key = `${audience} ${vapid.publicKey}`;
  const known = signatures.get(key);
  if (known && known.until > Date.now()) return known.value;
  // Push services want a way to reach the sender, and refuse one that isn't https.
  const contact = siteUrl().replace(/^http:/, "https:");
  const { Authorization } = getVapidHeaders(audience, contact, vapid.publicKey, vapid.privateKey, "aes128gcm");
  signatures.set(key, { value: Authorization, until: Date.now() + 6 * HOUR }); // it is valid for 12
  return Authorization;
}

const webPush: Sender = async (target, message, vapid) => {
  const topic = message.tag.replace(/[^\w-]/g, "").slice(0, 32); // only the newest per topic waits for a device that is off
  try {
    const { headers, body } = generateRequestDetails({ endpoint: target.address, keys: target.keys }, JSON.stringify(message), {
      TTL: TTL_SECONDS,
      urgency: "high",
      topic,
      contentEncoding: supportedContentEncodings.AES_128_GCM,
      headers: { Authorization: authorization(target.address, vapid) },
    });
    const sent = Object.fromEntries(Object.entries(headers).filter(([name]) => name !== "Content-Length").map(([name, value]) => [name, String(value)]));
    const res = await fetch(target.address, {
      method: "POST",
      headers: sent,
      body: new Uint8Array(body as Buffer),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    if (res.ok) return { ok: true, gone: false, error: null };
    return { ok: false, gone: res.status === 404 || res.status === 410, error: `The push service answered ${res.status}` };
  } catch (e) {
    const slow = e instanceof Error && e.name === "TimeoutError";
    return { ok: false, gone: false, error: slow ? "The push service took too long to answer" : "Could not reach the push service" };
  }
};

const SENDERS: Record<DeviceKind, Sender> = { web_push: webPush };

/** Never throws: a dead device is an ordinary result. */
export const sendPush: Sender = (target, message, vapid) => SENDERS[target.kind](target, message, vapid);

// Signs webhooks the Standard Webhooks way (standardwebhooks.com), so agents can check them with an
// existing library. docs/webhooks.md explains it for whoever writes the receiver.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const PREFIX = "whsec_";
/** A signature older (or newer) than this is refused, so a captured request can't be sent again later. */
export const REPLAY_WINDOW_SECONDS = 5 * 60;

export function newWebhookSecret(): string {
  return PREFIX + randomBytes(32).toString("base64");
}

function signature(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.slice(PREFIX.length), "base64");
  return createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
}

export type WebhookHeaders = { "webhook-id": string; "webhook-timestamp": string; "webhook-signature": string };

export function signWebhook(secret: string, id: string, body: string, now = Date.now()): WebhookHeaders {
  const timestamp = String(Math.floor(now / 1000));
  return { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature(secret, id, timestamp, body)}` };
}

/** True if the request came from someone with the secret, unchanged, within the replay window. */
export function verifyWebhook(secret: string, headers: WebhookHeaders, body: string, now = Date.now()): boolean {
  const timestamp = headers["webhook-timestamp"];
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > REPLAY_WINDOW_SECONDS) return false;
  const expected = Buffer.from(signature(secret, headers["webhook-id"], timestamp, body));
  // More than one signature can be listed, separated by spaces.
  return headers["webhook-signature"].split(" ").some((entry) => {
    const [version, value = ""] = entry.split(",");
    const given = Buffer.from(value);
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

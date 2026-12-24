import { z } from "zod";

export const TRIGGER_MODES = ["webhook", "poll", "manual"] as const;
export type TriggerMode = (typeof TRIGGER_MODES)[number];

/** https, or http on this computer for trying out a receiver. fetch refuses a user name or password in a URL. */
function isWebhookUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, username, password } = new URL(value);
  if (username || password) return false;
  return protocol === "https:" || (protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname));
}

const webhookUrl = z.string().trim().max(2000, "That address is too long").refine(isWebhookUrl, "Enter an address that starts with https://, without a user name or password");

export const agentTriggerSchema = z.discriminatedUnion("trigger_mode", [
  z.object({ trigger_mode: z.literal("webhook"), webhook_url: webhookUrl }),
  z.object({ trigger_mode: z.enum(["poll", "manual"]) }),
]);
export type AgentTrigger = z.infer<typeof agentTriggerSchema>;

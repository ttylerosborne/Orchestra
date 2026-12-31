import { z } from "zod";
import { isSendableUrl } from "../public-url";

export const TRIGGER_MODES = ["webhook", "poll", "manual"] as const;
export type TriggerMode = (typeof TRIGGER_MODES)[number];

const webhookUrl = z.string().trim().max(2000, "That address is too long").refine(isSendableUrl, "Enter an address that starts with https://, without a user name or password");

export const agentTriggerSchema = z.discriminatedUnion("trigger_mode", [
  z.object({ trigger_mode: z.literal("webhook"), webhook_url: webhookUrl }),
  z.object({ trigger_mode: z.enum(["poll", "manual"]) }),
]);
export type AgentTrigger = z.infer<typeof agentTriggerSchema>;

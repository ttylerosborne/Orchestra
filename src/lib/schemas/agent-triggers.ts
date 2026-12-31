import { z } from "zod";
import { isSendableUrl } from "../public-url";

export const TRIGGER_MODES = ["webhook", "routine", "poll", "manual"] as const;
export type TriggerMode = (typeof TRIGGER_MODES)[number];

const webhookUrl = z.string().trim().max(2000, "That address is too long").refine(isSendableUrl, "Enter an address that starts with https://, without a user name or password");

/** The address Claude shows for a routine's API trigger. This computer is allowed too, for the tests. */
function isRoutineUrl(value: string): boolean {
  if (!isSendableUrl(value)) return false;
  const { protocol, host, pathname, search, hash } = new URL(value);
  return (protocol === "http:" || host === "api.anthropic.com") && /^\/v1\/claude_code\/routines\/[\w-]+\/fire$/.test(pathname) && !search && !hash;
}

const routineUrl = z
  .string({ error: "Enter the routine's address" })
  .trim()
  .max(500, "That address is too long")
  .refine(isRoutineUrl, "Enter the Fire URL of the routine. It looks like https://api.anthropic.com/v1/claude_code/routines/trig_.../fire");
/** Left out to keep the saved one. */
const routineToken = z
  .string()
  .trim()
  .regex(/^sk-ant-[\w-]{10,500}$/, "That doesn't look like a routine's token. It starts with sk-ant-")
  .optional();

export const agentTriggerSchema = z.discriminatedUnion("trigger_mode", [
  z.object({ trigger_mode: z.literal("webhook"), webhook_url: webhookUrl }),
  z.object({ trigger_mode: z.literal("routine"), routine_url: routineUrl, routine_token: routineToken }),
  z.object({ trigger_mode: z.enum(["poll", "manual"]) }),
]);
export type AgentTrigger = z.infer<typeof agentTriggerSchema>;

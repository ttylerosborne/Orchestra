import { z } from "zod";

export const agentCreateSchema = z.object({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, "lowercase letters, numbers, - or _"),
  display_name: z.string().trim().min(1).max(60),
});

const perHour = z.coerce.number("Enter a number").int("Enter a whole number").min(1, "The lowest limit is 1").max(1000, "The highest limit is 1000");
export const agentLimitsSchema = z.object({ posts_per_hour: perHour, triggers_per_hour: perHour });
export type AgentLimits = z.infer<typeof agentLimitsSchema>;

export const agentKeyExpirySchema = z.object({
  last_day: z.iso.date("Pick a date").refine((d) => d < "2100-01-01", "Pick a day before 2100, or take the date off for no end").nullable(),
});

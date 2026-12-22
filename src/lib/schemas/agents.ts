import { z } from "zod";

export const agentCreateSchema = z.object({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, "lowercase letters, numbers, - or _"),
  display_name: z.string().trim().min(1).max(60),
});

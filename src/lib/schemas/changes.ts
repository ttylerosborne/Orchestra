import { z } from "zod";

export const CHANGE_TYPES = ["list", "task", "comment", "attachment", "doc", "message", "request"] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

export const changesQuerySchema = z.object({
  since: z
    .string()
    .regex(/^(latest|\d{1,15})$/, "use the cursor from your last call, or latest")
    .optional()
    .describe("The cursor from your last call. Leave it out to start from the beginning, or send latest to start from now"),
  types: z
    .string()
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(CHANGE_TYPES)).min(1))
    .optional()
    .describe(`One or more of ${CHANGE_TYPES.join(", ")}, comma separated. All of them if left out`),
  limit: z.coerce.number().int().min(1).max(500).default(100).describe("How many history rows to read. Things changed more than once come back once, so there can be fewer"),
});
export type ChangesQuery = z.infer<typeof changesQuerySchema>;

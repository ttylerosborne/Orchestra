import { z } from "zod";
import type { Health } from "../health";
import { timestamp } from "./shared";
import type { Operations } from "./types";

const healthSchema = z.strictObject({
  ok: z.boolean(),
  missing_migrations: z.array(z.string()).describe("Migrations this version needs that the database doesn't have"),
  backup: z.strictObject({
    state: z.enum(["ok", "late", "none"]).describe("late: older than 36 hours. none: no backup was ever recorded, which does not make ok false"),
    last_at: timestamp.nullable(),
  }),
  deliveries: z
    .strictObject({
      pending: z.int(),
      stuck: z.int().describe("Pending for 15 minutes past their time, so retries are not running"),
      failed: z.int().describe("Given up on in the last 7 days"),
    })
    .describe("Webhooks to agents"),
  errors_last_day: z.int().describe("How many errors GET /api/v1/errors?from=everyone has from the last 24 hours"),
}) satisfies z.ZodType<Health>;

export const healthComponents = { Health: healthSchema };

export const healthOperations = {
  "GET /api/v1/health": {
    id: "getHealth",
    tag: "About",
    summary: "Whether Orchestra is well",
    description: "GET /api/health is a short version that needs no key and answers 503 when something is wrong.",
    success: { 200: z.strictObject({ health: healthSchema }) },
  },
} satisfies Operations;

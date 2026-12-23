import { z } from "zod";
import type { Usage } from "../usage";
import type { Operations } from "./types";

const usageSchema = z.strictObject({
  used_bytes: z.int(),
  limit_bytes: z.int(),
  percent: z.int().describe("Rounded down"),
  level: z.enum(["ok", "warning", "full"]).describe("warning from 80 percent, full from 100"),
}) satisfies z.ZodType<Usage>;

export const usageComponents = { Usage: usageSchema };

export const usageOperations = {
  "GET /api/v1/usage": {
    id: "getUsage",
    tag: "About",
    summary: "How much of the free storage and database is used",
    success: { 200: z.strictObject({ usage: z.strictObject({ files: usageSchema, database: usageSchema }) }) },
  },
} satisfies Operations;

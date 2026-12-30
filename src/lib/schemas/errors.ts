import { z } from "zod";
import { paging } from "./paging";

export const ERROR_SOURCES = ["web", "api", "mcp", "system"] as const;
export type ErrorSource = (typeof ERROR_SOURCES)[number];

export const errorQuerySchema = z.object({
  from: z.enum(["me", "everyone"]).default("me").describe("Whose errors: your own, or everyone's, the owner's screens included"),
  ...paging(50, 200),
});

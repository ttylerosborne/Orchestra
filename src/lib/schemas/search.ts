import { z } from "zod";
import { SEARCH_TYPES } from "../choices";
import { STATUSES } from "./tasks";

export { SEARCH_TYPES, type SearchType } from "../choices";

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)).min(1));

const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

/** Query string of GET /api/v1/search. */
export const searchQuerySchema = z.object({
  q: z.string().trim().min(1, "q is required").max(200),
  type: csv(SEARCH_TYPES).optional(),
  list_id: z.string().uuid().optional(),
  status: csv(STATUSES).optional(),
  include_done: flag,
  include_archived: flag,
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(1000).default(0),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

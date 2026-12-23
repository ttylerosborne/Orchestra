import { z } from "zod";
import { paging } from "./paging";

export const LIST_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type ListColor = (typeof LIST_COLORS)[number];

const name = z.string().trim().min(1).max(120);
const color = z.enum(LIST_COLORS).nullable();

export const listCreateSchema = z.object({ name, color: color.optional() });
export type ListCreate = z.infer<typeof listCreateSchema>;

export const listUpdateSchema = z
  .object({
    name,
    color,
    archived: z.boolean().describe("true hides the list and its tasks, false brings them back"),
    position: z.number(),
    after_id: z.string().uuid().nullable().describe("Puts the list right after this one, or first when null"),
  })
  .partial()
  .refine((v) => v.position === undefined || v.after_id === undefined, "send position or after_id, not both")
  .refine((v) => Object.keys(v).length > 0, "nothing to update");
export type ListUpdate = z.infer<typeof listUpdateSchema>;

export const listQuerySchema = z.object({
  archived: z.enum(["true", "false", "all"]).optional().describe("false if left out"),
  ...paging(200, 500),
});

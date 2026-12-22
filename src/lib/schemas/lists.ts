import { z } from "zod";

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
    archived: z.boolean(),
    position: z.number(),
    /** Put the list right after this one, or first when null. */
    after_id: z.string().uuid().nullable(),
  })
  .partial()
  .refine((v) => v.position === undefined || v.after_id === undefined, "send position or after_id, not both")
  .refine((v) => Object.keys(v).length > 0, "nothing to update");
export type ListUpdate = z.infer<typeof listUpdateSchema>;

export const listQuerySchema = z.object({ archived: z.enum(["true", "false", "all"]).optional() });

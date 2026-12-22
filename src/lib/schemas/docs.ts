import { z } from "zod";

const title = z.string().trim().min(1).max(500);
const body = z.string().max(200_000);

export const docCreateSchema = z.object({
  title,
  body_md: body.optional(),
  list_id: z.string().uuid().nullish(),
});
export type DocCreate = z.infer<typeof docCreateSchema>;

export const docUpdateSchema = z
  .object({ title, body_md: body, list_id: z.string().uuid().nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "nothing to update");
export type DocUpdate = z.infer<typeof docUpdateSchema>;

/** The body is required here, so a call that forgets it can't look like it saved something. */
export const docUpsertSchema = z.object({ title, body_md: body, list_id: z.string().uuid().nullish() });
export type DocUpsert = z.infer<typeof docUpsertSchema>;

/** One autosave from an editor. See saveDocBody in src/lib/repo/docs.ts. */
export const docBodySchema = z.object({
  body_md: body,
  base_hash: z.string().regex(/^[0-9a-f]{32}$/, "use the body_hash you got with the doc").optional(),
  edit_id: z.number().int().positive().nullish(),
});
export type DocBody = z.infer<typeof docBodySchema>;

export const docQuerySchema = z.object({
  title: z.string().trim().min(1).max(500).optional().describe("The exact title, ignoring case"),
  q: z.string().max(200).optional().describe("Full-text search"),
  list_id: z.string().uuid().optional(),
  deleted: z.enum(["true", "false"]).optional().describe("true returns only deleted docs"),
  limit: z.coerce.number().int().min(1).max(500).optional().describe("200 if left out"),
});

// Every edit carries the whole old and new body, so the default page is small.
export const docActivityQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });

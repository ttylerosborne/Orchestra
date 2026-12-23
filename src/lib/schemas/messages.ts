import { z } from "zod";
import { paging } from "./paging";

export const MENTION_STATUSES = ["pending", "delivered", "seen", "replied", "failed", "held"] as const;
export type MentionStatus = (typeof MENTION_STATUSES)[number];

const limit = z.coerce.number().int().min(1).max(200).default(50);

export const messageCreateSchema = z.object({
  body_md: z.string().trim().min(1).max(20_000),
  reply_to_id: z.string().uuid().nullish(),
});
export type MessageCreate = z.infer<typeof messageCreateSchema>;

export const messageQuerySchema = z
  .object({ before: z.string().uuid().optional(), after: z.string().uuid().optional(), limit })
  .refine((q) => !(q.before && q.after), "use before or after, not both");
export type MessageQuery = z.infer<typeof messageQuerySchema>;

// The cursor is the last_activity_at and id of a thread: opaque to callers, sortable to us.
const threadCursor = z.tuple([z.iso.datetime({ precision: 6 }), z.guid()]);

export const threadQuerySchema = z.object({
  before: z
    .string()
    .refine((s) => threadCursor.safeParse(s.split("_")).success, "use next_cursor from the previous page")
    .optional()
    .describe("next_cursor from the previous page"),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ThreadQuery = z.infer<typeof threadQuerySchema>;

export const inboxQuerySchema = z.object({
  status: z
    .string()
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(MENTION_STATUSES)).min(1))
    .optional()
    .describe(`One or more of ${MENTION_STATUSES.join(", ")}, comma separated`),
  ...paging(50, 200),
});
export type InboxQuery = z.infer<typeof inboxQuerySchema>;

export const mentionAckSchema = z.object({ status: z.enum(["seen", "replied"]) });
export type MentionAck = z.infer<typeof mentionAckSchema>["status"];

import { z } from "zod";
import type { Change } from "../repo/types";
import { changesQuerySchema } from "../schemas";
import { docSummarySchema } from "./docs";
import { fileSchema } from "./files";
import { listSchema } from "./lists";
import { messageSchema } from "./messages";
import { requestSchema } from "./requests";
import { actorSchema, timestamp, uuid } from "./shared";
import { commentSchema, taskSchema } from "./tasks";
import type { Operations } from "./types";

const entry = <T extends string, I extends z.ZodType>(type: T, item: I) =>
  z.strictObject({
    type: z.literal(type),
    id: uuid,
    action: z.enum(["created", "updated", "deleted"]).describe("A restored item comes back as updated"),
    item: item.nullable().describe("The item as it is now, or null if it was deleted"),
    via: z.enum(["web", "api", "mcp", "system"]),
    changed_at: timestamp,
    actor: actorSchema.describe("Who changed it last"),
  });

const changeSchema = z.discriminatedUnion("type", [
  entry("list", listSchema.omit({ open_count: true })),
  entry("task", taskSchema.omit({ list_name: true, subtask_count: true, subtask_done: true })),
  entry("comment", commentSchema),
  entry("attachment", fileSchema),
  entry("doc", docSummarySchema.omit({ list_name: true })),
  entry("message", messageSchema),
  entry("request", requestSchema.extend({ about: requestSchema.shape.about.omit({ title: true, deleted: true }) })),
]) satisfies z.ZodType<Change>;

export const changeComponents = { Change: changeSchema };

export const changeOperations = {
  "GET /api/v1/changes": {
    id: "listChanges",
    tag: "Changes",
    summary: "What changed since your last call",
    description: [
      "For keeping a copy up to date without fetching everything again. Save every item that comes back, remove the deleted ones,",
      "and send the cursor as since next time. While has_more is true, call again right away.",
      "Each thing appears once per call, as it is now. Items leave out counts and list names, which you can work out from the lists and tasks,",
      "docs come without their bodies, and a request says what it is about only by type, id and number. Archiving a list is only a change to the list, and deleting a task or a doc isn't a change to its comments",
      "and files, so hide those along with it and keep them in case it's restored.",
    ].join(" "),
    query: changesQuerySchema,
    success: { 200: z.strictObject({ changes: z.array(changeSchema), cursor: z.string(), has_more: z.boolean() }) },
  },
} satisfies Operations;

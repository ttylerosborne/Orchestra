import { z } from "zod";
import type { List } from "../repo/types";
import { LIST_COLORS, listCreateSchema, listQuerySchema, listUpdateSchema } from "../schemas";
import { nextCursor, uuid } from "./shared";
import type { Operations } from "./types";

export const listSchema = z.strictObject({
  id: uuid,
  name: z.string(),
  color: z.enum(LIST_COLORS).nullable(),
  position: z.number(),
  archived: z.boolean(),
  open_count: z.int().describe("Tasks that aren't done, not counting subtasks"),
}) satisfies z.ZodType<List>;

export const listComponents = { List: listSchema };

const listRef = "The list's uuid";

export const listOperations = {
  "GET /api/v1/lists": {
    id: "listLists",
    tag: "Lists",
    summary: "Lists in order",
    query: listQuerySchema,
    success: { 200: z.strictObject({ lists: z.array(listSchema), next_cursor: nextCursor }) },
  },
  "POST /api/v1/lists": {
    id: "createList",
    tag: "Lists",
    summary: "Create a list",
    body: listCreateSchema,
    success: { 201: z.strictObject({ list: listSchema }) },
  },
  "GET /api/v1/lists/:id": {
    id: "getList",
    tag: "Lists",
    summary: "One list, archived or not",
    ref: listRef,
    success: { 200: z.strictObject({ list: listSchema }) },
  },
  "PATCH /api/v1/lists/:id": {
    id: "updateList",
    tag: "Lists",
    summary: "Rename, recolor, reorder, archive or restore a list",
    description: "Send only the fields to change, and at least one. Send position or after_id, not both.",
    ref: listRef,
    body: listUpdateSchema,
    success: { 200: z.strictObject({ list: listSchema }) },
  },
} satisfies Operations;

import { z } from "zod";
import type { List } from "../repo/types";
import { listCreateSchema } from "../schemas";
import { uuid } from "./shared";
import type { Operations } from "./types";

const listSchema = z.strictObject({
  id: uuid,
  name: z.string(),
  color: z.string().nullable(),
  position: z.number(),
  open_count: z.int().describe("Tasks that aren't done, not counting subtasks"),
}) satisfies z.ZodType<List>;

export const listComponents = { List: listSchema };

export const listOperations = {
  "GET /api/v1/lists": {
    id: "listLists",
    tag: "Lists",
    summary: "All lists",
    success: { 200: z.strictObject({ lists: z.array(listSchema) }) },
  },
  "POST /api/v1/lists": {
    id: "createList",
    tag: "Lists",
    summary: "Create a list",
    body: listCreateSchema,
    success: { 201: z.strictObject({ list: listSchema }) },
  },
} satisfies Operations;

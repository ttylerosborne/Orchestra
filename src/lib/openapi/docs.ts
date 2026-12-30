import { z } from "zod";
import type { Doc, DocSummary } from "../repo/types";
import { docActivityQuerySchema, docBodySchema, docCreateSchema, docQuerySchema, docUpdateSchema, docUpsertSchema } from "../schemas";
import { backlinksField } from "./links";
import { activitySchema, actorSchema, nextCursor, timestamp, uuid } from "./shared";
import type { Operations } from "./types";

export const docSummarySchema = z.strictObject({
  id: uuid,
  number: z.int(),
  title: z.string(),
  list_id: uuid.nullable(),
  list_name: z.string().nullable(),
  body_length: z.int(),
  body_hash: z.string().describe("Changes whenever the body does. Send it as base_hash when you save the body"),
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: timestamp.nullable(),
  created_by: uuid,
  updated_by: uuid,
  updated_by_actor: actorSchema,
}) satisfies z.ZodType<DocSummary>;

const docSchema = docSummarySchema.extend({ body_md: z.string() }) satisfies z.ZodType<Doc>;

export const docComponents = { Doc: docSchema, DocSummary: docSummarySchema };
export const docRef = "The doc's uuid or its number (docs and tasks are numbered separately)";

export const docOperations = {
  "GET /api/v1/docs": {
    id: "listDocs",
    tag: "Docs",
    summary: "Find docs, without their bodies, last changed first",
    query: docQuerySchema,
    success: { 200: z.strictObject({ docs: z.array(docSummarySchema), next_cursor: nextCursor }) },
  },
  "POST /api/v1/docs": {
    id: "createDoc",
    tag: "Docs",
    summary: "Create a doc",
    body: docCreateSchema,
    success: { 201: z.strictObject({ doc: docSchema }) },
    errors: [404],
  },
  "PUT /api/v1/docs": {
    id: "saveDocByTitle",
    tag: "Docs",
    summary: "Create a doc, or overwrite the one with the same title (ignoring case)",
    description: "201 if it was created, 200 if not. Leaving list_id out keeps the doc where it is.",
    body: docUpsertSchema,
    success: {
      200: z.strictObject({ doc: docSchema, created: z.literal(false) }),
      201: z.strictObject({ doc: docSchema, created: z.literal(true) }),
    },
    errors: [404],
  },
  "GET /api/v1/docs/:id": {
    id: "getDoc",
    tag: "Docs",
    summary: "One doc with its body and what mentions it",
    ref: docRef,
    success: { 200: z.strictObject({ doc: docSchema, backlinks: backlinksField }) },
  },
  "PATCH /api/v1/docs/:id": {
    id: "updateDoc",
    tag: "Docs",
    summary: "Change a doc",
    description: "Send only the fields to change, and at least one. The guide for agents is the owner's to change, so a key gets a 400 for it.",
    ref: docRef,
    body: docUpdateSchema,
    success: { 200: z.strictObject({ doc: docSchema }) },
  },
  "PUT /api/v1/docs/:id/body": {
    id: "saveDocBody",
    tag: "Docs",
    summary: "Save the body from an editor that saves as you type",
    description:
      "Send the body_hash you started from as base_hash, and you get a 409 instead of overwriting someone else's change. Send the edit_id from the last reply to keep one sitting as one history entry. edit_id is null when the save left nothing to record.",
    ref: docRef,
    body: docBodySchema,
    success: { 200: z.strictObject({ doc: docSchema, edit_id: z.int().nullable() }) },
    errors: [409],
  },
  "DELETE /api/v1/docs/:id": {
    id: "deleteDoc",
    tag: "Docs",
    summary: "Delete a doc. It can be restored",
    description: "The guide for agents can't be deleted, which gives a 400.",
    ref: docRef,
    success: { 204: null },
  },
  "POST /api/v1/docs/:id/restore": {
    id: "restoreDoc",
    tag: "Docs",
    summary: "Bring back a deleted doc",
    ref: docRef,
    success: { 200: z.strictObject({ doc: docSchema }) },
  },
  "GET /api/v1/docs/:id/activity": {
    id: "listDocActivity",
    tag: "Docs",
    summary: "Who changed what on a doc, newest first",
    description: "An edit has the old body in changes.body_md.from. PATCH that back to undo it.",
    ref: docRef,
    query: docActivityQuerySchema,
    success: { 200: z.strictObject({ activity: z.array(activitySchema), next_cursor: nextCursor }) },
  },
} satisfies Operations;

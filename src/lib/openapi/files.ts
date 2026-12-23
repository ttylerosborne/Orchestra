import { z } from "zod";
import type { Attachment } from "../repo/types";
import { pageQuerySchema, uploadFinishSchema, uploadStartSchema } from "../schemas";
import { actorSchema, nextCursor, timestamp, uuid } from "./shared";
import { docRef } from "./docs";
import { taskRef } from "./tasks";
import type { Operations } from "./types";

export const fileSchema = z.strictObject({
  id: uuid,
  owner_type: z.enum(["task", "doc"]),
  owner_id: uuid,
  filename: z.string(),
  mime: z.string().describe("Worked out from the contents, not the name"),
  size_bytes: z.int(),
  created_at: timestamp,
  uploaded_by: actorSchema,
}) satisfies z.ZodType<Attachment>;

export const fileComponents = { File: fileSchema };
const fileRef = "The file's uuid";

export const fileOperations = {
  "GET /api/v1/tasks/:id/files": {
    id: "listTaskFiles",
    tag: "Files",
    summary: "Files on a task, oldest first",
    ref: taskRef,
    query: pageQuerySchema,
    success: { 200: z.strictObject({ files: z.array(fileSchema), next_cursor: nextCursor }) },
  },
  "POST /api/v1/tasks/:id/files": {
    id: "attachTaskFile",
    tag: "Files",
    summary: "Attach a file to a task, up to 4 MB",
    description: "For files up to 10 MB, use startTaskUpload and finishUpload.",
    ref: taskRef,
    body: "file",
    success: { 201: z.strictObject({ file: fileSchema }) },
    errors: [413, 415, 503],
  },
  "POST /api/v1/tasks/:id/files/upload-url": {
    id: "startTaskUpload",
    tag: "Files",
    summary: "Attach a file to a task, up to 10 MB, step 1",
    description: "Send the bytes to upload.url with upload.method and upload.headers, then call finishUpload with upload_token. Nothing is attached until then.",
    ref: taskRef,
    body: uploadStartSchema,
    success: {
      200: z.strictObject({
        upload: z.strictObject({ url: z.url(), method: z.literal("PUT"), headers: z.record(z.string(), z.string()) }),
        upload_token: z.string(),
      }),
    },
    errors: [413, 415, 503],
  },
  "GET /api/v1/docs/:id/files": {
    id: "listDocFiles",
    tag: "Files",
    summary: "Files on a doc, oldest first",
    ref: docRef,
    query: pageQuerySchema,
    success: { 200: z.strictObject({ files: z.array(fileSchema), next_cursor: nextCursor }) },
  },
  "POST /api/v1/docs/:id/files": {
    id: "attachDocFile",
    tag: "Files",
    summary: "Attach a file to a doc, up to 4 MB",
    description: "For files up to 10 MB, use startDocUpload and finishUpload.",
    ref: docRef,
    body: "file",
    success: { 201: z.strictObject({ file: fileSchema }) },
    errors: [413, 415, 503],
  },
  "POST /api/v1/docs/:id/files/upload-url": {
    id: "startDocUpload",
    tag: "Files",
    summary: "Attach a file to a doc, up to 10 MB, step 1",
    description: "Send the bytes to upload.url with upload.method and upload.headers, then call finishUpload with upload_token. Nothing is attached until then.",
    ref: docRef,
    body: uploadStartSchema,
    success: {
      200: z.strictObject({
        upload: z.strictObject({ url: z.url(), method: z.literal("PUT"), headers: z.record(z.string(), z.string()) }),
        upload_token: z.string(),
      }),
    },
    errors: [413, 415, 503],
  },
  "POST /api/v1/files": {
    id: "finishUpload",
    tag: "Files",
    summary: "Attach a file up to 10 MB, step 2",
    description: "Checks what arrived and attaches it. Safe to repeat.",
    body: uploadFinishSchema,
    success: { 201: z.strictObject({ file: fileSchema }) },
    errors: [404, 413, 415, 503],
  },
  "GET /api/v1/files/:id": {
    id: "getFile",
    tag: "Files",
    summary: "One file's details",
    ref: fileRef,
    success: { 200: z.strictObject({ file: fileSchema }) },
  },
  "GET /api/v1/files/:id/content": {
    id: "downloadFile",
    tag: "Files",
    summary: "The file itself",
    description: "Redirects to a link that works for a minute, so follow redirects.",
    ref: fileRef,
    success: { 302: null },
    errors: [503],
  },
  "DELETE /api/v1/files/:id": {
    id: "deleteFile",
    tag: "Files",
    summary: "Remove a file",
    ref: fileRef,
    success: { 204: null },
  },
} satisfies Operations;

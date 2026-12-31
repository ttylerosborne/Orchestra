// Shapes used by more than one area.
import { z } from "zod";
import type { Activity, Actor } from "../repo/types";

export const uuid = z.uuid();
export const timestamp = z.iso.datetime();

export const actorSchema = z.strictObject({
  id: uuid,
  kind: z.enum(["human", "agent"]),
  handle: z.string(),
  display_name: z.string(),
}) satisfies z.ZodType<Pick<Actor, "id" | "kind" | "handle" | "display_name">>;

export const activitySchema = z.strictObject({
  id: z.int(),
  action: z.string().describe("created, updated or deleted"),
  entity_type: z.string().describe("What changed: task, comment, attachment, doc and so on"),
  entity_id: uuid,
  changes: z
    .record(z.string(), z.strictObject({ from: z.unknown(), to: z.unknown() }))
    .describe("Each changed field with its old and new value. Empty when something was created"),
  via: z.enum(["web", "api", "mcp", "system"]),
  device: z.string().nullable().describe("Which of Tyler's own devices it was made on, when it came from his iPhone app. null for everything else"),
  created_at: timestamp,
  actor: actorSchema.omit({ id: true }),
}) satisfies z.ZodType<Activity>;

/** null on the last page. Otherwise send it back as cursor for the next one. */
export const nextCursor = z.string().nullable().describe("Send it back as cursor for the next page. null on the last page");

export const errorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string().describe("Stable, for code to check. For example unauthorized, invalid_request, invalid_json or not_found"),
    message: z.string().describe("For people to read"),
    details: z.array(z.looseObject({ path: z.array(z.union([z.string(), z.number()])), message: z.string() })).optional().describe("Which fields were wrong"),
  }),
});

export const sharedComponents = { Actor: actorSchema, Activity: activitySchema, Error: errorSchema };

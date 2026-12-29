import { z } from "zod";
import type { LoggedError } from "../repo/types";
import { ERROR_SOURCES, errorQuerySchema } from "../schemas";
import { actorSchema, nextCursor, timestamp } from "./shared";
import type { Operations } from "./types";

const loggedErrorSchema = z.strictObject({
  id: z.int(),
  at: timestamp,
  source: z.enum(ERROR_SOURCES).describe("web is the owner's screens, and system is work Orchestra does by itself, like sending webhooks"),
  route: z.string().describe('What was called, like "PATCH /api/v1/tasks/:id", or the name of an MCP tool'),
  status: z.int().describe("The HTTP status, or the one REST would have given for an MCP tool"),
  code: z.string().describe("The error code the caller got"),
  message: z.string().describe("Shortened, with anything the caller typed taken out"),
  actor: actorSchema.nullable().describe("null when nobody was signed in"),
}) satisfies z.ZodType<LoggedError>;

export const errorComponents = { LoggedError: loggedErrorSchema };

export const errorOperations = {
  "GET /api/v1/errors": {
    id: "listErrors",
    tag: "About",
    summary: "What went wrong in the last 30 days, newest first",
    description:
      "Your own failed calls, unless from asks for everyone's. Request bodies, queries and keys are never kept. " +
      "At most 100 mistakes and 100 server faults an hour are kept for each agent. Not listed: calls with a missing or wrong key, and MCP tool calls whose input was refused before the tool ran (the tool's answer says what was wrong).",
    query: errorQuerySchema,
    success: { 200: z.strictObject({ errors: z.array(loggedErrorSchema), next_cursor: nextCursor }) },
  },
} satisfies Operations;

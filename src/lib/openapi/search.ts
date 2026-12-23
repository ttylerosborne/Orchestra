import { z } from "zod";
import type { SearchResponse, SearchResult } from "../repo/types";
import { SEARCH_TYPES, searchQuerySchema, STATUSES } from "../schemas";
import { actorSchema, timestamp, uuid } from "./shared";
import type { Operations } from "./types";

const count = z.int().min(0);

const searchResultSchema = z.strictObject({
  type: z.enum(SEARCH_TYPES),
  id: uuid,
  title: z.string().describe("A comment or message has no title of its own, so this says what it is"),
  snippet: z.string().describe("Plain text around the match. Never HTML, so escape it like any other text"),
  snippet_marks: z
    .array(z.tuple([z.int(), z.int()]))
    .describe("Where the matched words are in snippet, as [start, end) character positions. Highlight from these"),
  url: z.string().describe("Path of the screen it opens on in the web app"),
  rank: z.number().describe("Higher is a better match. Only for ordering"),
  exact: z.boolean().describe("true when q was a task number and this is that task"),
  at: timestamp.describe("Last change for a task or doc, time written for a comment or message"),
  number: z.int().nullable().describe("Task or doc number. null for a comment or message"),
  status: z.enum(STATUSES).nullable().describe("Of the task, or of the task a comment is on"),
  list: z.strictObject({ id: uuid, name: z.string() }).nullable(),
  task: z.strictObject({ id: uuid, number: z.int(), title: z.string() }).nullable().describe("The task a comment is on"),
  author: actorSchema.nullable().describe("Who wrote a comment or message"),
}) satisfies z.ZodType<SearchResult>;

const searchResponseSchema = z.strictObject({
  query: z.string(),
  loosened_to: z
    .string()
    .nullable()
    .describe("Set when q found nothing and a shorter last word did. The results are for this query"),
  results: z.array(searchResultSchema),
  counts: z
    .strictObject({ task: count, doc: count, comment: count, message: count })
    .describe("Every match of each type, whatever the type filter and the page"),
  has_more: z.boolean(),
}) satisfies z.ZodType<SearchResponse>;

export const searchComponents = { SearchResult: searchResultSchema };

export const searchOperations = {
  "GET /api/v1/search": {
    id: "search",
    tag: "Search",
    summary: "One search across tasks, docs, comments and messages",
    description:
      'Best match first. Every word must match, "quoted words" must be next to each other, -word leaves results out, and the last word also matches as the start of a word. ' +
      "A task number (12 or #12) puts that task first. Done tasks and archived lists are left out unless asked for, and deleted items never show. " +
      "A status filter leaves out docs and messages, and a list filter leaves out messages, because they have none.",
    query: searchQuerySchema,
    success: { 200: searchResponseSchema },
  },
} satisfies Operations;

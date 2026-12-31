import { z } from "zod";
import type { OwnerRequest } from "../repo/types";
import { ABOUT_TYPES, REQUEST_KINDS, REQUEST_STATUSES, requestCreateSchema, requestQuerySchema } from "../schemas";
import { actorSchema, nextCursor, timestamp, uuid } from "./shared";
import type { Operations } from "./types";

export const requestSchema = z.strictObject({
  id: uuid,
  kind: z.enum(REQUEST_KINDS),
  question: z.string(),
  choices: z.array(z.string()).describe("What the owner can tap. The answer can still be something else, in the owner's own words"),
  status: z.enum(REQUEST_STATUSES),
  answer: z.string().nullable().describe("One of the choices, or the owner's own words. null until it is answered"),
  about: z.strictObject({
    type: z.enum(ABOUT_TYPES),
    id: uuid,
    number: z.int().nullable().describe("null for a message"),
    title: z.string().describe("For a message, the start of its text"),
    deleted: z.boolean().describe("Whether the task or doc was deleted after the question was asked"),
  }),
  asked_by: actorSchema,
  created_at: timestamp,
  answered_at: timestamp.nullable(),
  answer_message_id: uuid.nullable().describe("The feed message that carried the answer. It mentions the agent that asked, so it is also in that agent's inbox"),
}) satisfies z.ZodType<OwnerRequest>;

export const requestComponents = { Request: requestSchema };

export const requestOperations = {
  "GET /api/v1/requests": {
    id: "listRequests",
    tag: "Requests",
    summary: "Questions to the owner, oldest first",
    description: "Your own open ones, unless status or from asks for more.",
    query: requestQuerySchema,
    success: { 200: z.strictObject({ requests: z.array(requestSchema), next_cursor: nextCursor }) },
  },
  "POST /api/v1/requests": {
    id: "createRequest",
    tag: "Requests",
    summary: "Ask the owner something",
    description:
      "The only way to ask the owner for a decision, a review or an answer. It shows on the owner's Needs me screen until it is answered or you withdraw it. " +
      "Ask one question per request, about a task, doc or message that exists. Mentioning the owner in the feed is for news that needs no answer. " +
      "The answer comes to your inbox as a feed message that mentions you, with request_id set, and by webhook or routine if you use one. Only the owner can answer. " +
      "You get a 409 for a question you already have open about the same thing, and when you have 20 open. You get a 429 after 10 questions in an hour, also if you withdrew some.",
    body: requestCreateSchema,
    success: { 201: z.strictObject({ request: requestSchema }) },
    errors: [404, 409],
  },
  "GET /api/v1/requests/:id": {
    id: "getRequest",
    tag: "Requests",
    summary: "One question, with its answer if there is one",
    ref: "The request's uuid",
    success: { 200: z.strictObject({ request: requestSchema }) },
  },
  "POST /api/v1/requests/:id/withdraw": {
    id: "withdrawRequest",
    tag: "Requests",
    summary: "Take back a question of yours that no longer needs an answer",
    description: "404 if another agent asked it. 409 if it was already answered.",
    ref: "The request's uuid",
    success: { 200: z.strictObject({ request: requestSchema }) },
    errors: [409],
  },
} satisfies Operations;

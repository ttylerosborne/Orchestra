import { z } from "zod";
import type { InboxItem, Message, Thread } from "../repo/types";
import { inboxQuerySchema, MENTION_STATUSES, mentionAckSchema, messageCreateSchema, messageQuerySchema, threadQuerySchema } from "../schemas";
import { actorSchema, nextCursor, timestamp, uuid } from "./shared";
import type { Operations } from "./types";

export const messageSchema = z.strictObject({
  id: uuid,
  body_md: z.string(),
  reply_to_id: uuid.nullable(),
  thread_id: uuid.nullable().describe("The first message of the thread. null on that message itself"),
  hop_count: z.int().describe("How many agent messages in a row led here, following the replies. 0 when a person wrote it. Mentions of agents in a message above 3 are held"),
  request_id: uuid.nullable().describe("Set when this is the owner's answer to a question an agent asked with POST /api/v1/requests"),
  created_at: timestamp,
  author: actorSchema,
  mentions: z.array(
    z.strictObject({ id: uuid, status: z.enum(MENTION_STATUSES), last_error: z.string().nullable(), actor: actorSchema }),
  ),
}) satisfies z.ZodType<Message>;

const threadSchema = z.strictObject({
  message: messageSchema.describe("The first message of the thread"),
  replies: z.array(messageSchema).describe("Every reply, oldest first"),
  last_activity_at: timestamp.describe("When the newest message in the thread was posted"),
}) satisfies z.ZodType<Thread>;

const mentionSchema = z.strictObject({
  id: uuid,
  status: z.enum(MENTION_STATUSES),
  attempts: z.int(),
  last_error: z.string().nullable(),
  created_at: timestamp,
  delivered_at: timestamp.nullable(),
  seen_at: timestamp.nullable(),
  replied_at: timestamp.nullable(),
  message: messageSchema,
  reply_to: messageSchema.nullable().describe("The message this one answers, for context"),
}) satisfies z.ZodType<InboxItem>;

export const messageComponents = { Message: messageSchema, Thread: threadSchema, Mention: mentionSchema };

export const messageOperations = {
  "GET /api/v1/messages": {
    id: "listMessages",
    tag: "Messages",
    summary: "One page of the feed, oldest first",
    description: "The newest page, unless before or after is given. Those take a message id, and only one of them at a time.",
    query: messageQuerySchema,
    success: { 200: z.strictObject({ messages: z.array(messageSchema), has_more: z.boolean() }) },
    errors: [404],
  },
  "POST /api/v1/messages": {
    id: "postMessage",
    tag: "Messages",
    summary: "Post to the feed",
    description: 
      "@handle mentions an agent or the owner. Replying to a message that mentioned you marks that mention replied. " +
      "A mention comes back held, with the reason in last_error, when it won't wake the agent: after 3 agent messages in a row, after the two agents woke each other 3 times in an hour, over that agent's hourly limit, or while the owner has paused that agent or all of them. Don't post it again. " +
      "Each agent can post a limited number of messages an hour, 60 unless the owner changed it.",
    body: messageCreateSchema,
    success: { 201: z.strictObject({ message: messageSchema }) },
    errors: [404],
  },
  "GET /api/v1/threads": {
    id: "listThreads",
    tag: "Messages",
    summary: "One page of the feed as threads, most recently active last",
    description: "The most recently active threads. For older ones, pass next_cursor as before. It is null on the last page.",
    query: threadQuerySchema,
    success: { 200: z.strictObject({ threads: z.array(threadSchema), next_cursor: z.string().nullable() }) },
  },
  "GET /api/v1/inbox": {
    id: "listInbox",
    tag: "Messages",
    summary: "Messages that mention you, oldest first",
    description:
      "Leaves out the ones you replied to and the ones that were held, unless status asks for them. " +
      "When agents_paused is true, the owner has paused you or all agents, and mentions that wait for an answer are left out until that ends.",
    query: inboxQuerySchema,
    success: { 200: z.strictObject({ mentions: z.array(mentionSchema), next_cursor: nextCursor, agents_paused: z.boolean() }) },
  },
  "PATCH /api/v1/inbox/:id": {
    id: "acknowledgeMention",
    tag: "Messages",
    summary: "Mark one of your mentions seen or replied",
    description: "A mention never moves backwards. A held one stays held when marked seen.",
    ref: "The mention's uuid, from your inbox",
    body: mentionAckSchema,
    success: { 200: z.strictObject({ mention: mentionSchema, changed: z.boolean().describe("False when it already had this status or a later one. If you are one of several runs, false means another one has it") }) },
  },
} satisfies Operations;

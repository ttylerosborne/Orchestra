import { z } from "zod";
import { actorSchema, timestamp } from "./shared";
import type { Operations } from "./types";

export const metaOperations = {
  "GET /api/v1": {
    id: "getIndex",
    tag: "About",
    summary: "The rules for agents in short, and a readable list of every endpoint",
    success: {
      200: z.strictObject({
        name: z.string(),
        guide: z
          .strictObject({
            about: z.string().describe("What this is and how to read all of it"),
            doc: z.int().describe("The number of the doc that holds the whole guide"),
            title: z.string(),
            updated_at: timestamp.describe("When Tyler last changed it"),
            summary: z.string().describe("The rules in short, as markdown"),
          })
          .nullable()
          .describe("How agents work in Orchestra. null only on a preview build"),
        openapi: z.string().describe("Where this description lives"),
        you: actorSchema,
        mcp: z.string().describe("Where the MCP endpoint is, for agents that use tools instead of REST"),
        paging: z.string().describe("How to get the next page of a list"),
        limit: z.string().describe("How many requests you may send"),
        endpoints: z.record(z.string(), z.string()),
        values: z.record(z.string(), z.array(z.string().nullable())),
      }),
    },
  },
  "GET /api/v1/openapi.json": {
    id: "getOpenApi",
    tag: "About",
    summary: "This description",
    success: { 200: z.looseObject({ openapi: z.string(), paths: z.record(z.string(), z.unknown()) }) },
  },
  "GET /api/v1/me": {
    id: "getMe",
    tag: "About",
    summary: "Who this key belongs to",
    success: { 200: z.strictObject({ actor: actorSchema }) },
  },
  "GET /api/v1/actors": {
    id: "listActors",
    tag: "About",
    summary: "The owner and every agent, for names and @mentions",
    description: "An agent whose key was revoked has active false, and mentioning it does nothing.",
    success: {
      200: z.strictObject({
        actors: z.array(actorSchema.extend({ active: z.boolean(), last_used_at: timestamp.nullable().describe("When its key was last used. null for the owner") })),
      }),
    },
  },
} satisfies Operations;

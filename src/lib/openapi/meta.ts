import { z } from "zod";
import { actorSchema } from "./shared";
import type { Operations } from "./types";

export const metaOperations = {
  "GET /api/v1": {
    id: "getIndex",
    tag: "About",
    summary: "A short, readable list of every endpoint",
    success: {
      200: z.strictObject({
        name: z.string(),
        openapi: z.string().describe("Where this description lives"),
        you: actorSchema,
        mcp: z.string().describe("Where the MCP endpoint is, for agents that use tools instead of REST"),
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
} satisfies Operations;

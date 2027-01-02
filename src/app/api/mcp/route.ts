// The MCP endpoint: Orchestra as tools for any agent that speaks MCP, signed in with its API key,
// or with OAuth for apps that can't send one (src/lib/oauth.ts).
// Stateless Streamable HTTP, for the 2026-07-28 protocol and for 2025 clients (mcp-handler serves both).
import { after } from "next/server";
import { createMcpHandler } from "mcp-handler";
import { originValidationResponse } from "@modelcontextprotocol/server";
import { ZodError } from "zod";
import { actorForAccessToken, actorForApiKey, ConflictError, countRequest, getGuide, logError, NotFoundError, RateLimitError, ValidationError, type Actor } from "@/lib/repo";
import { BAD_TEXT, isBadText } from "@/lib/db";
import { originOf, resourceMetadataUrl } from "@/lib/oauth";
import { mcpInstructions, MCP_TOOLS, type McpTool } from "@/lib/mcp/tools";

function result(data: unknown, isError = false) {
  // Through JSON once, so dates become strings in both forms of the answer.
  const plain = JSON.parse(JSON.stringify(data));
  return { content: [{ type: "text" as const, text: JSON.stringify(plain, null, 2) }], structuredContent: plain, isError };
}

/** A mistake the agent can fix comes back as a tool error it can read. Anything else is logged and kept vague. */
function failure(e: unknown) {
  if (e instanceof ZodError) return result({ error: { code: "invalid_request", message: "The input failed validation", details: e.issues } }, true);
  if (e instanceof ValidationError) return result({ error: { code: "invalid_request", message: e.message } }, true);
  if (isBadText(e)) return result({ error: { code: "invalid_request", message: BAD_TEXT } }, true);
  if (e instanceof NotFoundError) return result({ error: { code: "not_found", message: e.message } }, true);
  if (e instanceof ConflictError) return result({ error: { code: "conflict", message: e.message } }, true);
  if (e instanceof RateLimitError) return result({ error: { code: "rate_limited", message: e.message } }, true);
  console.error(e);
  return result({ error: { code: "internal", message: "Something went wrong" } }, true);
}

const createHandler = (instructions: string) => createMcpHandler(
  (server) => {
    for (const tool of MCP_TOOLS as readonly McpTool[]) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.input,
          annotations: { readOnlyHint: tool.readOnly, destructiveHint: false, openWorldHint: false },
          _meta: { "orchestra/rest": tool.rest },
        },
        async (input, ctx) => {
          const actor = ctx.http?.authInfo?.extra?.actor as Actor | undefined;
          if (!actor) return failure(new Error("MCP tool called without an actor"));
          try {
            return result(await tool.run(actor, input));
          } catch (e) {
            after(() => logError(e, { source: "mcp", route: tool.name, actor }));
            return failure(e);
          }
        },
      );
    }
  },
  { serverInfo: { name: "orchestra", version: "1.0.0" }, instructions, telemetry: false },
);

let current: { instructions: string; handler: ReturnType<typeof createHandler> } | undefined;

/** The instructions carry the guide, which Tyler can edit at any time, so a change to it needs a new handler. */
async function handlerForNow() {
  const instructions = mcpInstructions(await getGuide());
  if (current?.instructions !== instructions) current = { instructions, handler: createHandler(instructions) };
  return current.handler;
}

/** Says no, and where to sign in. Claude starts its sign-in from this header. */
function unauthorized(req: Request, sentKey: boolean) {
  const error = sentKey ? ', error="invalid_token"' : "";
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing, invalid, expired or revoked API key. Send Authorization: Bearer <key>." } },
    { status: 401, headers: { "www-authenticate": `Bearer realm="orchestra"${error}, resource_metadata="${resourceMetadataUrl(originOf(req.headers))}"`, "cache-control": "no-store" } },
  );
}

function tooMany(e: RateLimitError) {
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32029, message: e.message } },
    { status: 429, headers: { "retry-after": String(e.retryAfterSeconds), "cache-control": "no-store" } },
  );
}

/** Older clients may send a list of messages in one request. */
async function messagesIn(req: Request): Promise<number> {
  if (req.method !== "POST") return 1;
  const body: unknown = await req.clone().json().catch(() => null); // the handler answers what can't be read
  return Array.isArray(body) ? Math.max(body.length, 1) : 1;
}

/** Same key check as the REST API, plus tokens from an OAuth sign-in. Cookies are never read here, so a browser session can't be borrowed. */
async function mcp(req: Request): Promise<Response> {
  // A browser page on another site must not reach this endpoint (the spec's DNS rebinding rule).
  // Agents are not browsers and send no Origin, so they pass.
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").replace(/:\d+$/, "");
  const rejected = originValidationResponse(req, [host]);
  if (rejected) return rejected;

  const auth = req.headers.get("authorization") ?? "";
  const key = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : null;
  const actor = (await actorForApiKey(key)) ?? (await actorForAccessToken(key));
  if (!actor) return unauthorized(req, Boolean(key));
  try {
    await countRequest(actor.id, await messagesIn(req));
  } catch (e) {
    if (e instanceof RateLimitError) return tooMany(e);
    throw e;
  }

  // The key itself is not passed on, only who it belongs to.
  req.auth = { token: "", clientId: actor.handle, scopes: [], extra: { actor } };
  return (await handlerForNow())(req);
}

export { mcp as GET, mcp as POST, mcp as DELETE };

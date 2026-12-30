import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { BAD_TEXT, isBadText } from "./db";
import { actorForApiKey, ConflictError, countRequest, FileRefusedError, NotFoundError, RateLimitError, StorageNotReadyError, ValidationError, type Actor } from "./repo";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function apiError(status: number, code: string, message: string, details?: unknown) {
  return json({ error: { code, message, ...(details ? { details } : {}) } }, status);
}

type Handler<C> = (req: Request, actor: Actor, ctx: C) => Promise<Response>;

/** Wraps a route handler: checks the bearer key and turns known errors into JSON. */
export function withAgent<C>(handler: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    const auth = req.headers.get("authorization") ?? "";
    const key = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : null;
    const actor = await actorForApiKey(key);
    if (!actor) return apiError(401, "unauthorized", "Missing, invalid, expired or revoked API key. Send Authorization: Bearer <key>.");
    try {
      await countRequest(actor.id);
      return await handler(req, actor, ctx);
    } catch (e) {
      if (e instanceof ZodError) return apiError(400, "invalid_request", "Request body failed validation", e.issues);
      if (e instanceof FileRefusedError) return apiError(e.status, e.code, e.message);
      if (e instanceof StorageNotReadyError) return apiError(503, "storage_not_ready", e.message);
      if (e instanceof ValidationError) return apiError(400, "invalid_request", e.message);
      if (e instanceof NotFoundError) return apiError(404, "not_found", e.message);
      if (e instanceof ConflictError) return apiError(409, "conflict", e.message);
      if (e instanceof RateLimitError) {
        const res = apiError(429, "rate_limited", e.message);
        res.headers.set("retry-after", String(e.retryAfterSeconds));
        return res;
      }
      if (isBadText(e)) return apiError(400, "invalid_request", BAD_TEXT);
      if (e instanceof SyntaxError) return apiError(400, "invalid_json", "Body must be valid JSON");
      console.error(e);
      return apiError(500, "internal", "Something went wrong");
    }
  };
}

export async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (!text) return {};
  return JSON.parse(text);
}

export function publicActor(a: Actor) {
  return { id: a.id, kind: a.kind, handle: a.handle, display_name: a.display_name };
}

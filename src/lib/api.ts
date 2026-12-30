import "server-only";
import { after, NextResponse } from "next/server";
import { knownFailure, routePattern } from "./failure";
import { actorForApiKey, countRequest, logError, RateLimitError, type Actor } from "./repo";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function apiError(status: number, code: string, message: string, details?: unknown) {
  return json({ error: { code, message, ...(details ? { details } : {}) } }, status);
}

type Handler<C> = (req: Request, actor: Actor, ctx: C) => Promise<Response>;

/** Wraps a route handler: checks the bearer key, turns known errors into JSON and keeps every failure in the error log. */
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
      const route = routePattern(req.method, req.url, await (ctx as { params?: Promise<Record<string, string>> })?.params);
      after(() => logError(e, { source: "api", route, actor }));
      const known = knownFailure(e);
      if (!known) {
        console.error(e);
        return apiError(500, "internal", "Something went wrong");
      }
      const res = apiError(known.status, known.code, known.message, known.details);
      if (e instanceof RateLimitError) res.headers.set("retry-after", String(e.retryAfterSeconds));
      return res;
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

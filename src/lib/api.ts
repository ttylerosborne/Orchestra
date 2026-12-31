import "server-only";
import { after, NextResponse } from "next/server";
import { onDevice } from "./db";
import { knownFailure, routePattern } from "./failure";
import { actorForApiKey, countRequest, logError, ownerForDeviceToken, RateLimitError, type Actor } from "./repo";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function apiError(status: number, code: string, message: string, details?: unknown) {
  return json({ error: { code, message, ...(details ? { details } : {}) } }, status);
}

/** The key or token a caller sent, if any. */
export function bearer(req: Request): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : null;
}

/** Whoever is calling: an agent by its key, or Tyler by the token of one of his devices. */
async function whoIs(token: string | null): Promise<{ actor: Actor; deviceId: string | null } | null> {
  const mine = await ownerForDeviceToken(token);
  if (mine) return { actor: mine.owner, deviceId: mine.deviceId };
  const actor = await actorForApiKey(token);
  return actor && { actor, deviceId: null };
}

type Handler<C> = (req: Request, actor: Actor, ctx: C) => Promise<Response>;

/** Wraps a route handler: checks the bearer key or device token, turns known errors into JSON and keeps every failure in the error log. */
export function withAgent<C>(handler: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    const caller = await whoIs(bearer(req));
    if (!caller) return apiError(401, "unauthorized", "Missing, invalid, expired or revoked API key. Send Authorization: Bearer <key>.");
    const { actor, deviceId } = caller;
    try {
      await countRequest(actor.id);
      return await onDevice(deviceId, () => handler(req, actor, ctx));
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

/** For what only a signed-in device of Tyler's may do. An agent key gets the same answer as no key at all. */
export function withOwnerDevice(handler: (deviceId: string) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const mine = await ownerForDeviceToken(bearer(req));
    return mine ? handler(mine.deviceId) : apiError(401, "unauthorized", "This device isn't signed in, or was signed out.");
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

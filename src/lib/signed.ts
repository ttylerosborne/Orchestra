// Short-lived signed tokens for uploads and local file links. The purpose is part of the
// signature, so a token made for one thing can't be used for another (or as a session cookie).
import { b64url, hmac, safeEqual } from "./session";

export async function signToken(purpose: string, data: object, ttlSeconds: number, now = Date.now()): Promise<string> {
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ ...data, exp: now + ttlSeconds * 1000 })));
  return `${payload}.${await hmac(`${purpose}.${payload}`)}`;
}

/** The signed data, or null if the token is forged, expired or made for another purpose. */
export async function readToken<T>(purpose: string, token: string, now = Date.now()): Promise<T | null> {
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(sig, await hmac(`${purpose}.${payload}`))) return null;
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  return data.exp > now ? (data as T) : null;
}

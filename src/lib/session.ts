// Signed session cookie for the single owner. Uses Web Crypto so it runs in the proxy too.

/** Cookies are only marked Secure on the live site. The tests and local work run without https. */
export const SECURE_COOKIES = process.env.NODE_ENV === "production" && !process.env.E2E;
/** Browsers only take a __Host- cookie from this exact site over https, so nothing else can set or replace it. */
export const SESSION_COOKIE = SECURE_COOKIES ? "__Host-orchestra_session" : "orchestra_session";
export const SESSION_DAYS = 30;
/** Used to set the cookie and to clear it. Browsers ignore any change to a __Host- cookie that leaves out Secure. */
export const SESSION_COOKIE_OPTIONS = { httpOnly: true, secure: SECURE_COOKIES, sameSite: "lax", path: "/" } as const;

function secret(): string {
  const s =
    process.env.SESSION_SECRET ||
    process.env.SUPABASE_JWT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.ORCHESTRA_PASSWORD;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return s;
}

const enc = new TextEncoder();

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function hmac(data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Compares without stopping at the first difference, so timing gives nothing away. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSessionToken(now = Date.now()): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ sub: "owner", iat: now, exp: now + SESSION_DAYS * 86400_000 })));
  return `${payload}.${await hmac(payload)}`;
}

/**
 * When a valid token was made, or null if it is forged or expired. Tokens from before they carried a time
 * get it from their end date. Doesn't know about "Sign out everywhere": requireOwner checks that.
 */
export async function sessionIssuedAt(token: string | undefined, now = Date.now()): Promise<number | null> {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  if (!safeEqual(sig, await hmac(payload))) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    if (json.sub !== "owner" || typeof json.exp !== "number" || json.exp <= now) return null;
    return typeof json.iat === "number" ? json.iat : json.exp - SESSION_DAYS * 86400_000;
  } catch {
    return null;
  }
}

export async function verifySessionToken(token: string | undefined, now = Date.now()): Promise<boolean> {
  return (await sessionIssuedAt(token, now)) !== null;
}

/** Whether a session survives the last "Sign out everywhere". */
export const issuedAfter = (issuedAt: number, cutoff: number | null): boolean => cutoff === null || issuedAt > cutoff;

import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { loginPath, PATH_HEADER } from "./next-path";
import { attemptLogin, getOwner, isSessionLive, type Actor } from "./repo";
import { SESSION_COOKIE } from "./session";

export function passwordMatches(input: string): boolean {
  const expected = process.env.ORCHESTRA_PASSWORD;
  if (!expected) throw new Error("ORCHESTRA_PASSWORD is not set");
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export type SignInResult = { ok: true } | { error: string; status: 401 | 429 | 503; code: string };

/** The one place a password is checked, for the sign-in page and for devices, so they share the limit on tries. */
export async function signIn(h: Headers, password: string): Promise<SignInResult> {
  if (!process.env.ORCHESTRA_PASSWORD) {
    return { error: "No password is set up yet. Add ORCHESTRA_PASSWORD in Vercel, then redeploy.", status: 503, code: "not_set_up" };
  }
  if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
    return { error: "No database is connected yet. Connect Supabase in Vercel's Storage tab, then redeploy.", status: 503, code: "not_set_up" };
  }
  const ip = (h.get("x-forwarded-for") || "local").split(",")[0].trim();
  const result = await attemptLogin(ip, () => passwordMatches(password));
  if (result === "limited") return { error: "Too many tries. Wait 15 minutes and try again.", status: 429, code: "rate_limited" };
  if (result === "wrong") return { error: "That password didn't work.", status: 401, code: "wrong_password" };
  return { ok: true };
}

/**
 * For pages, server actions and the screens' own routes: the signed-in owner, or a redirect to /login.
 * Every page calls it, not only the layout, because moving between pages doesn't run the layout again.
 * The layout and the page of one request share the answer.
 */
export const requireOwner = cache(async (): Promise<Actor> => {
  if (!(await isSessionLive((await cookies()).get(SESSION_COOKIE)?.value))) redirect(loginPath((await headers()).get(PATH_HEADER)));
  return getOwner();
});

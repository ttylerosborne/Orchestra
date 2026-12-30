import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { loginPath, PATH_HEADER } from "./next-path";
import { getOwner, sessionsCutoff, type Actor } from "./repo";
import { issuedAfter, SESSION_COOKIE, sessionIssuedAt } from "./session";

export function passwordMatches(input: string): boolean {
  const expected = process.env.ORCHESTRA_PASSWORD;
  if (!expected) throw new Error("ORCHESTRA_PASSWORD is not set");
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * For pages, server actions and the screens' own routes: the signed-in owner, or a redirect to /login.
 * Every page calls it, not only the layout, because moving between pages doesn't run the layout again.
 * The layout and the page of one request share the answer.
 */
export const requireOwner = cache(async (): Promise<Actor> => {
  const issuedAt = await sessionIssuedAt((await cookies()).get(SESSION_COOKIE)?.value);
  if (issuedAt === null || !issuedAfter(issuedAt, await sessionsCutoff())) redirect(loginPath((await headers()).get(PATH_HEADER)));
  return getOwner();
});

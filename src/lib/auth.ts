import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getOwner, type Actor } from "./repo";
import { SESSION_COOKIE, verifySessionToken } from "./session";

export function passwordMatches(input: string): boolean {
  const expected = process.env.ORCHESTRA_PASSWORD;
  if (!expected) throw new Error("ORCHESTRA_PASSWORD is not set");
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** For server components and server actions: the signed-in owner, or a redirect to /login. */
export async function requireOwner(): Promise<Actor> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!(await verifySessionToken(token))) redirect("/login");
  return getOwner();
}

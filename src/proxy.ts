import { NextResponse, type NextRequest } from "next/server";
import { COLORS_COOKIE, COLORS_COOKIE_AGE, isColorSetId } from "@/lib/colors";
import { buildCsp } from "@/lib/csp";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";

// Redirects signed-out visitors to /login, and gives every page its content security policy.
// The agent API checks its own keys. Headers that are the same on every response are in next.config.ts.
export async function proxy(request: NextRequest) {
  const isLogin = request.nextUrl.pathname === "/login";
  if (!isLogin && !(await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value))) {
    const url = new URL("/login", request.url);
    const next = request.nextUrl.pathname + request.nextUrl.search;
    if (next !== "/") url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce, {
    dev: process.env.NODE_ENV === "development",
    storageUrl: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL,
  });
  // Next.js reads the nonce from the request header and puts it on its own scripts.
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);

  // Safari drops a cookie written by a page's own script after 7 days. Sending the color choice back
  // from here on every page makes it a server cookie, which lasts, and keeps pushing its end date on.
  const colors = request.cookies.get(COLORS_COOKIE)?.value;
  if (isColorSetId(colors)) {
    response.cookies.set(COLORS_COOKIE, colors, {
      path: "/",
      maxAge: COLORS_COOKIE_AGE,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
    });
  }
  return response;
}

export const config = {
  matcher: ["/((?!api/|\\.well-known/|_next/|manifest.webmanifest|icons/|favicon.png|apple-touch-icon.png|sw.js).*)"],
};

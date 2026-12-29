// Where to go after signing in. Only a path inside Orchestra is allowed, so a sign-in link
// can't be made to hand you on to another site.

export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  // Browsers read "//host" and "/\host" as another site, and drop tabs and newlines before they decide.
  if (/[\\\u0000-\u001f\u007f]/.test(next) || next.startsWith("//")) return "/";
  return next;
}

/** Request header in which src/proxy.ts passes on the address that was asked for. */
export const PATH_HEADER = "x-orchestra-path";

/** The sign-in page, which goes on to this path afterwards. */
export function loginPath(path: string | null): string {
  return path && path !== "/" ? `/login?${new URLSearchParams({ next: path })}` : "/login";
}

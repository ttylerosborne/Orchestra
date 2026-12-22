// Where to go after signing in. Only a path inside Orchestra is allowed, so a sign-in link
// can't be made to hand you on to another site.

export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  // Browsers read "//host" and "/\host" as another site, and drop tabs and newlines before they decide.
  if (/[\\\u0000-\u001f\u007f]/.test(next) || next.startsWith("//")) return "/";
  return next;
}

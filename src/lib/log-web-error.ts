import { getOwner, logError, sessionsCutoff } from "./repo";
import { issuedAfter, SESSION_COOKIE, sessionIssuedAt } from "./session";

type Request = { method: string; headers: NodeJS.Dict<string | string[]> };

/** routePath is the file's pattern, like "/tasks/[id]", so nothing from the address itself is kept. */
export async function logWebError(error: unknown, request: Request, { routePath, routeType }: { routePath: string; routeType: string }) {
  const route = `${request.method} ${routePath.replace(/\/\([^)]+\)/g, "").replace(/\/(page|route)$/, "") || "/"}${routeType === "action" ? " (action)" : ""}`;
  // Agents never get here with a name: withAgent and the MCP endpoint log what fails once the key is known.
  const isApi = routePath.startsWith("/api/");
  const actor = !isApi && (await isOwner(request.headers.cookie)) ? await getOwner().catch(() => null) : null;
  await logError(error, { source: isApi ? "api" : "web", route, actor });
}

async function isOwner(cookie: string | string[] | undefined): Promise<boolean> {
  const cookies = (Array.isArray(cookie) ? cookie.join("; ") : (cookie ?? "")).split(/;\s*/);
  const token = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  try {
    const issuedAt = await sessionIssuedAt(token);
    return issuedAt !== null && issuedAfter(issuedAt, await sessionsCutoff());
  } catch {
    return false;
  }
}

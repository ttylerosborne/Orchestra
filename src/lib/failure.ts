// Turns an error into what a caller may see, and into what the error log may keep.
import { ZodError } from "zod";
import { BAD_TEXT, isBadText } from "./db";
import { ConflictError, FileRefusedError, NotFoundError, RateLimitError, StorageNotReadyError, ValidationError } from "./repo/errors";

export type Failure = { status: number; code: string; message: string; details?: unknown };

/** An error the caller can do something about. Null means it is ours. */
export function knownFailure(e: unknown): Failure | null {
  if (e instanceof ZodError) return { status: 400, code: "invalid_request", message: "Request body failed validation", details: e.issues };
  if (e instanceof FileRefusedError) return { status: e.status, code: e.code, message: e.message };
  if (e instanceof StorageNotReadyError) return { status: 503, code: "storage_not_ready", message: e.message };
  if (e instanceof ValidationError) return { status: 400, code: "invalid_request", message: e.message };
  if (e instanceof NotFoundError) return { status: 404, code: "not_found", message: e.message };
  if (e instanceof ConflictError) return { status: 409, code: "conflict", message: e.message };
  if (e instanceof RateLimitError) return { status: 429, code: "rate_limited", message: e.message };
  if (isBadText(e)) return { status: 400, code: "invalid_request", message: BAD_TEXT };
  if (e instanceof SyntaxError) return { status: 400, code: "invalid_json", message: "Body must be valid JSON" };
  return null;
}

/**
 * Takes out whatever a caller may have typed. Error messages quote it, so everything from the first quote mark
 * to the last goes, and so do addresses and any long run of characters (keys, tokens, ids).
 */
export function redact(text: string): string {
  return text
    .replace(/"[^]*"/g, '"..."')
    .replace(/`[^]*`/g, "`...`")
    .replace(/(?<!\w)'[^]*'/g, "'...'") // not the one in "isn't"
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[address]")
    .replace(/\S+@\S+/g, "[address]")
    .replace(/[^\s"'`]{24,}/g, "[removed]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/** The short version that is safe to keep. */
export function loggedFailure(e: unknown): Failure {
  if (e instanceof ZodError) {
    // Zod's own messages can repeat field names the caller made up, so only the place and the kind of problem stay.
    const where = e.issues.slice(0, 5).map((i) => `${i.path.join(".") || "input"} (${i.code})`);
    return { status: 400, code: "invalid_request", message: redact(`Failed validation: ${where.join(", ")}`) };
  }
  const known = knownFailure(e);
  if (known) return { status: known.status, code: known.code, message: redact(known.message) };
  // The production build shortens class names, and "d" would tell nobody anything.
  const name = e instanceof Error && e.name.endsWith("Error") ? e.name : "Error";
  const code = e instanceof Error && "code" in e && typeof e.code === "string" ? ` ${e.code}` : "";
  return { status: 500, code: "internal", message: redact(`${name}${code}: ${e instanceof Error ? e.message : "not an error object"}`) };
}

/** "GET /api/v1/tasks/12" with params { id: "12" } gives "GET /api/v1/tasks/:id". The query is left out. */
export function routePattern(method: string, url: string, params: Record<string, string | string[] | undefined> = {}): string {
  const names = new Map(Object.entries(params).flatMap(([name, v]) => (typeof v === "string" ? [[decode(v), `:${name}`]] : [])));
  return `${method} ${new URL(url).pathname.split("/").map((part) => names.get(decode(part)) ?? part).join("/")}`;
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

// The rules of OAuth sign-in for the MCP server: which apps may connect, where they may be sent back to,
// and what a valid request looks like. No database here, see src/lib/repo/oauth.ts for codes and tokens.
import { createHash } from "node:crypto";
import { safeEqual } from "./session";

export const MCP_PATH = "/api/mcp";

export type OAuthClient = { id: string; name: string; allows: (redirectUri: string) => boolean };

const CLAUDE_CALLBACKS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];

/** An app on the computer in front of you listens on a port that changes every time, so the port and path are free. */
function isLoopback(uri: string): boolean {
  if (!URL.canParse(uri) || /[\u0000-\u0020\u007f]|%00/.test(uri)) return false;
  const u = new URL(uri);
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) && !u.username && !u.password && !u.hash && !uri.includes("#");
}

/**
 * The apps that may sign in. Registering doesn't store anything: it gives back the id of the entry that owns the
 * app's address, so a stranger can't fill the database, or pass off another site as Claude.
 * To let in another web app, add its exact callback address here.
 */
export const OAUTH_CLIENTS: readonly OAuthClient[] = [
  { id: "claude", name: "Claude", allows: (uri) => CLAUDE_CALLBACKS.includes(uri) },
  { id: "local-app", name: "An app on this computer", allows: isLoopback },
];

export const oauthClient = (id: string | null | undefined) => OAUTH_CLIENTS.find((c) => c.id === id);

export function clientForRedirects(uris: string[]): OAuthClient | undefined {
  return uris.length ? OAUTH_CLIENTS.find((c) => uris.every((uri) => c.allows(uri))) : undefined;
}

/** The address this request came in on. It has to be the one typed into the app, which may not be Vercel's main one. */
export function originOf(headers: Pick<Headers, "get">): string {
  const first = (name: string) => headers.get(name)?.split(",")[0].trim();
  const host = first("x-forwarded-host") || first("host") || "localhost";
  const proto = first("x-forwarded-proto") || (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`;

export function resourceMetadata(origin: string) {
  return {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    resource_name: "Orchestra",
  };
}

export function serverMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  };
}

/** Whether a request that names what it wants a token for means this MCP server. Leaving it out is fine: there is only one. */
export function isOurResource(resource: string | null | undefined, origin: string): boolean {
  if (!resource) return true;
  if (!URL.canParse(resource)) return false;
  return new URL(resource).href.replace(/\/$/, "") === new URL(`${origin}${MCP_PATH}`).href;
}

export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  return safeEqual(createHash("sha256").update(verifier).digest("base64url"), challenge);
}

export type AuthorizeRequest = { client: OAuthClient; redirectUri: string; state: string | null; codeChallenge: string };

/** The app's own address, with the answer added. `iss` lets the app check who answered. */
export function answerUrl(origin: string, to: { redirectUri: string; state: string | null }, answer: Record<string, string>): string {
  const url = new URL(to.redirectUri);
  for (const [k, v] of Object.entries(answer)) url.searchParams.set(k, v);
  if (to.state !== null) url.searchParams.set("state", to.state);
  url.searchParams.set("iss", origin);
  return url.href;
}

/**
 * Reads the link an app opened. "stop" means we can't trust where it wants to send you, so nobody is sent anywhere.
 * "return" means the app is known but asked wrongly, and hears about it at its own address.
 */
export function readAuthorizeRequest(
  query: URLSearchParams,
  origin: string,
): { kind: "ok"; request: AuthorizeRequest } | { kind: "stop"; message: string } | { kind: "return"; url: string } {
  const repeated = [...new Set(query.keys())].some((k) => query.getAll(k).length > 1);
  if (repeated) return { kind: "stop", message: "This link is not valid: it says the same thing twice." };
  const client = oauthClient(query.get("client_id"));
  if (!client) return { kind: "stop", message: "Orchestra doesn't know this app." };
  const redirectUri = query.get("redirect_uri") ?? "";
  if (!client.allows(redirectUri)) return { kind: "stop", message: "This link would send you to an address Orchestra doesn't know." };

  const state = query.get("state");
  const refuse = (error: string, error_description: string) =>
    ({ kind: "return", url: answerUrl(origin, { redirectUri, state }, { error, error_description }) }) as const;
  if (query.get("response_type") !== "code") return refuse("unsupported_response_type", "response_type must be code");
  const codeChallenge = query.get("code_challenge") ?? "";
  if (query.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
    return refuse("invalid_request", "PKCE with code_challenge_method S256 is required");
  }
  if (!isOurResource(query.get("resource"), origin)) return refuse("invalid_target", `resource must be ${origin}${MCP_PATH}`);
  return { kind: "ok", request: { client, redirectUri, state, codeChallenge } };
}

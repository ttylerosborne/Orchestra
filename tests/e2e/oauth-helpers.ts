import { createHash, randomBytes } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";

export const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

/** A new sign-in, the way Claude starts one: the link to open, and the secret that proves later who started it. */
export function startSignIn(baseURL: string, changes: Record<string, string> = {}) {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(8).toString("hex");
  const query = new URLSearchParams({
    response_type: "code",
    client_id: "claude",
    redirect_uri: CLAUDE,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${baseURL}/api/mcp`,
    ...changes,
  });
  return { url: `/oauth/authorize?${query}`, verifier, state };
}

/** Stands in for claude.ai, so a test never leaves this machine. */
export const fakeClaude = (page: Page) =>
  page.route("https://claude.ai/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Back at Claude</h1>" }));

/** Presses Connect as the given agent and returns what the app gets back in its address. */
export async function approve(page: Page, url: string, handle: string) {
  await fakeClaude(page);
  await page.goto(url);
  const option = await page.getByLabel("Work as").locator("option", { hasText: `(@${handle})` }).getAttribute("value");
  await page.getByLabel("Work as").selectOption(option!);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.waitForURL("https://claude.ai/**");
  return Object.fromEntries(new URL(page.url()).searchParams);
}

export const token = (request: APIRequestContext, form: Record<string, string>) => request.post("/api/oauth/token", { form });

/** The whole sign-in, from link to tokens. */
export async function signInApp(page: Page, request: APIRequestContext, baseURL: string, handle: string) {
  const start = startSignIn(baseURL);
  const { code } = await approve(page, start.url, handle);
  const form = { grant_type: "authorization_code", client_id: "claude", redirect_uri: CLAUDE, code, code_verifier: start.verifier };
  const res = await token(request, form);
  if (res.status() !== 200) throw new Error(await res.text());
  return { form, tokens: (await res.json()) as { access_token: string; refresh_token: string; token_type: string; expires_in: number } };
}

/** Calls one MCP tool with plain HTTP. */
export function callTool(request: APIRequestContext, accessToken: string, name: string, args: object = {}) {
  const version = "2026-07-28";
  return request.post("/api/mcp", {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json, text/event-stream", "mcp-protocol-version": version, "mcp-method": "tools/call", "mcp-name": name },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientInfo": { name: "oauth-e2e", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} },
      },
    },
  });
}

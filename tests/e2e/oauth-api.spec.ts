// OAuth sign-in for the MCP server, step by step and through the official MCP client.
import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/client";
import postgres from "postgres";
import { TEST_DB, TEST_PASSWORD } from "../../playwright.config";
import { REQUESTS_PER_MINUTE } from "../../src/lib/repo/request-limit";
import { signOutEverywhere } from "../../src/lib/repo/sessions";
import { createAgent, unique } from "./helpers";
import { approve, callTool, CLAUDE, signInApp, startSignIn, token } from "./oauth-helpers";

const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());
const hash = (raw: string) => createHash("sha256").update(raw).digest("hex");
const historyOf = (page: Page, handle: string) => page.getByTestId("agent-row").filter({ hasText: `@${handle}` }).getByTestId("key-history");
const refresh = (refresh_token: string) => ({ grant_type: "refresh_token", client_id: "claude", refresh_token });

test("the official MCP client signs in by itself, starting from only the address", async ({ page, baseURL }) => {
  const agent = await createAgent(page, "Official Client");
  const seen: { tokens?: unknown; client?: unknown; verifier?: string; link?: URL } = {};
  const provider = {
    redirectUrl: CLAUDE,
    clientMetadata: { redirect_uris: [CLAUDE], client_name: "Claude", token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
    clientInformation: () => seen.client,
    saveClientInformation: (c: unknown) => void (seen.client = c),
    tokens: () => seen.tokens,
    saveTokens: (t: unknown) => void (seen.tokens = t),
    redirectToAuthorization: (url: URL) => void (seen.link = url),
    saveCodeVerifier: (v: string) => void (seen.verifier = v),
    codeVerifier: () => seen.verifier!,
  } as unknown as OAuthClientProvider;
  const url = new URL("/api/mcp", baseURL);

  const first = new StreamableHTTPClientTransport(url, { authProvider: provider });
  await expect(new Client({ name: "e2e", version: "1" }).connect(first)).rejects.toThrow(UnauthorizedError);
  expect(seen.link!.searchParams.get("resource")).toBe(`${baseURL}/api/mcp`);

  await approve(page, seen.link!.href, agent.handle);
  await first.finishAuth(new URL(page.url()).searchParams);

  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
  const made = await client.callTool({ name: "create_task", arguments: { title: unique("Made by Claude") } });
  await client.close();
  const { task } = made.structuredContent as { task: { id: string } };
  const history = await sql`select g.via, a.handle from activity_log g join actors a on a.id = g.actor_id where g.entity_id = ${task.id}`;
  expect(history.map((h) => ({ ...h }))).toEqual([{ via: "mcp", handle: agent.handle }]);
});

test("a refused call says where to sign in, and the documents there agree", async ({ playwright, baseURL }) => {
  const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const refused = await signedOut.post("/api/mcp", { data: {} });
  expect(refused.status()).toBe(401);
  const where = `${baseURL}/.well-known/oauth-protected-resource/api/mcp`;
  expect(refused.headers()["www-authenticate"]).toBe(`Bearer realm="orchestra", resource_metadata="${where}"`);
  for (const path of [where, "/.well-known/oauth-protected-resource"]) {
    expect(await (await signedOut.get(path)).json()).toMatchObject({ resource: `${baseURL}/api/mcp`, authorization_servers: [baseURL] });
  }
  const server = await (await signedOut.get("/.well-known/oauth-authorization-server")).json();
  expect(server).toMatchObject({ issuer: baseURL, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
  await signedOut.dispose();
});

test("registering works for known addresses only", async ({ request }) => {
  const register = (data: unknown) => request.post("/api/oauth/register", { data });
  const ok = await register({ client_name: "Claude", redirect_uris: [CLAUDE], token_endpoint_auth_method: "client_secret_post" });
  expect(ok.status()).toBe(201);
  expect(await ok.json()).toMatchObject({ client_id: "claude", redirect_uris: [CLAUDE], token_endpoint_auth_method: "none" });
  expect(await (await register({ redirect_uris: ["http://localhost:4567/callback"] })).json()).toMatchObject({ client_id: "local-app" });

  const evil = await register({ client_name: "Claude", redirect_uris: ["https://evil.example/cb"] });
  expect(evil.status()).toBe(400);
  expect(await evil.json()).toMatchObject({ error: "invalid_redirect_uri" });
  for (const bad of [{}, { redirect_uris: [] }, { redirect_uris: "x" }, "not an object"]) expect((await register(bad)).status()).toBe(400);
});

test("a code needs the right secret, app and address, and works once", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "One Code");
  const start = startSignIn(baseURL!);
  const { code } = await approve(page, start.url, agent.handle);
  const good = { grant_type: "authorization_code", client_id: "claude", redirect_uri: CLAUDE, code, code_verifier: start.verifier };
  for (const wrong of [{ code_verifier: "x".repeat(43) }, { client_id: "local-app" }, { redirect_uri: "https://claude.com/api/mcp/auth_callback" }, { code: "oac_nope" }]) {
    const res = await token(request, { ...good, ...wrong });
    expect(res.status(), JSON.stringify(wrong)).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_grant" });
  }
  const res = await token(request, good);
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  const tokens = await res.json();
  expect(tokens).toEqual({ access_token: expect.stringMatching(/^oat_/), refresh_token: expect.stringMatching(/^ort_/), token_type: "Bearer", expires_in: 3600 });
  expect((await callTool(request, tokens.access_token, "get_inbox")).status()).toBe(200);

  // A second use means someone copied the code, so the connection ends too.
  expect(await (await token(request, good)).json()).toMatchObject({ error: "invalid_grant" });
  expect((await callTool(request, tokens.access_token, "get_inbox")).status()).toBe(401);
  await page.goto("/settings");
  await expect(historyOf(page, agent.handle)).toContainText("Claude was disconnected, because an old sign-in was used a second time");
});

test("the same code sent many times at once gives tokens once", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Code Race");
  const start = startSignIn(baseURL!);
  const { code } = await approve(page, start.url, agent.handle);
  const form = { grant_type: "authorization_code", client_id: "claude", code, code_verifier: start.verifier };
  const all = await Promise.all(Array.from({ length: 6 }, () => token(request, form)));
  expect(all.map((r) => r.status()).sort()).toEqual([200, 400, 400, 400, 400, 400]);
  // The history goes by these times, so the end must not come before the start.
  const [grant] = await sql`select revoked_at > code_used_at as in_order, ended_by from oauth_grants where code_hash = ${hash(code)}`;
  expect({ ...grant }).toEqual({ in_order: true, ended_by: "copied" });
});

test("an expired code is refused", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Late Code");
  const start = startSignIn(baseURL!);
  const { code } = await approve(page, start.url, agent.handle);
  await sql`update oauth_grants set code_expires_at = now() - interval '1 second' where code_hash = ${hash(code)}`;
  const res = await token(request, { grant_type: "authorization_code", client_id: "claude", redirect_uri: CLAUDE, code, code_verifier: start.verifier });
  expect(await res.json()).toMatchObject({ error: "invalid_grant" });
});

test("an expired access token is refused, and the refresh token gets a new one", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Expired");
  const { tokens } = await signInApp(page, request, baseURL!, agent.handle);
  await sql`update oauth_tokens set expires_at = now() - interval '1 second' where token_hash = ${hash(tokens.access_token)}`;
  const refused = await callTool(request, tokens.access_token, "get_inbox");
  expect(refused.status()).toBe(401);
  expect(refused.headers()["www-authenticate"]).toContain('error="invalid_token"');

  const next = await (await token(request, refresh(tokens.refresh_token))).json();
  expect(next.refresh_token).not.toBe(tokens.refresh_token);
  expect((await callTool(request, next.access_token, "get_inbox")).status()).toBe(200);

  await sql`update oauth_tokens set expires_at = now() - interval '1 second' where token_hash = ${hash(next.refresh_token)}`;
  expect(await (await token(request, refresh(next.refresh_token))).json()).toMatchObject({ error: "invalid_grant" });
});

test("a refresh token can be retried for a minute, and after that a reuse ends the connection", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Reuse");
  const { tokens } = await signInApp(page, request, baseURL!, agent.handle);
  expect(await (await token(request, { ...refresh(tokens.refresh_token), client_id: "local-app" })).json()).toMatchObject({ error: "invalid_grant" });
  const both = await Promise.all([token(request, refresh(tokens.refresh_token)), token(request, refresh(tokens.refresh_token))]);
  expect(both.map((r) => r.status())).toEqual([200, 200]);
  const latest = await both[1].json();

  await sql`update oauth_tokens set used_at = now() - interval '61 seconds' where token_hash = ${hash(tokens.refresh_token)}`;
  expect(await (await token(request, refresh(tokens.refresh_token))).json()).toMatchObject({ error: "invalid_grant" });
  expect((await callTool(request, latest.access_token, "get_inbox")).status()).toBe(401);
  expect((await token(request, refresh(latest.refresh_token))).status()).toBe(400);
});

test("two tokens from one retry can't both live on", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Two Branches");
  const { tokens } = await signInApp(page, request, baseURL!, agent.handle);
  const app = await (await token(request, refresh(tokens.refresh_token))).json();
  const copier = await (await token(request, refresh(tokens.refresh_token))).json();
  const next = await (await token(request, refresh(app.refresh_token))).json();
  expect((await callTool(request, next.access_token, "get_inbox")).status()).toBe(200);
  // The other branch is refused, and trying it ends the connection for both.
  expect((await token(request, refresh(copier.refresh_token))).status()).toBe(400);
  expect((await callTool(request, next.access_token, "get_inbox")).status()).toBe(401);
});

test("a used refresh token can't be retried once the app has moved on, even within the minute", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Moved On");
  const { tokens } = await signInApp(page, request, baseURL!, agent.handle);
  const second = await (await token(request, refresh(tokens.refresh_token))).json();
  const third = await (await token(request, refresh(second.refresh_token))).json();
  expect((await token(request, refresh(tokens.refresh_token))).status()).toBe(400);
  expect((await callTool(request, third.access_token, "get_inbox")).status()).toBe(200);
});

test("connecting Claude twice at the same moment leaves one connection", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Twice At Once");
  const forms = [];
  for (let i = 0; i < 4; i++) {
    const start = startSignIn(baseURL!);
    const { code } = await approve(page, start.url, agent.handle);
    forms.push({ grant_type: "authorization_code", client_id: "claude", code, code_verifier: start.verifier });
  }
  const all = await Promise.all(forms.map((form) => token(request, form)));
  expect(all.map((r) => r.status())).toEqual([200, 200, 200, 200]);
  const live = await sql`select 1 from oauth_grants g join actors a on a.id = g.actor_id where a.handle = ${agent.handle} and g.revoked_at is null`;
  expect(live).toHaveLength(1);
});

test("connecting Claude again as the same agent replaces the old connection, and leaves other agents alone", async ({ page, request, baseURL }) => {
  const [agent, other] = [await createAgent(page, "Again"), await createAgent(page, "Bystander")];
  const bystander = await signInApp(page, request, baseURL!, other.handle);
  const old = await signInApp(page, request, baseURL!, agent.handle);
  const fresh = await signInApp(page, request, baseURL!, agent.handle);
  expect((await callTool(request, old.tokens.access_token, "get_inbox")).status()).toBe(401);
  for (const live of [fresh, bystander]) expect((await callTool(request, live.tokens.access_token, "get_inbox")).status()).toBe(200);
  await page.goto("/settings");
  await expect(page.getByTestId("agent-row").filter({ hasText: `@${agent.handle}` }).getByTestId("connected-app")).toHaveCount(1);
  await expect(historyOf(page, agent.handle)).toContainText("Claude was connected again, which ended the older connection");

  // Many reconnects don't hide what happened to the key, and the newest event shows even for the oldest connection.
  await sql`
    insert into oauth_grants (actor_id, client_id, redirect_uri, code_hash, code_challenge, code_expires_at, code_used_at)
    select id, 'local-app', 'http://localhost', gen_random_uuid()::text, '', now(), now() - interval '1 hour' * n
    from actors, generate_series(1, 12) n where handle = ${agent.handle}`;
  await sql`
    update oauth_grants set revoked_at = now(), ended_by = 'owner' where client_id = 'local-app' and code_used_at < now() - interval '11 hours 30 minutes'
      and actor_id = (select id from actors where handle = ${agent.handle})`;
  await page.reload();
  await expect(historyOf(page, agent.handle)).toContainText("Tyler made key");
  await expect(historyOf(page, agent.handle)).toContainText("Tyler disconnected An app on this computer");
});

test("tokens only open the MCP server, are stored hashed, and stop when the agent is switched off", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Narrow");
  const { tokens } = await signInApp(page, request, baseURL!, agent.handle);
  expect((await request.get("/api/v1/me", { headers: { authorization: `Bearer ${tokens.access_token}` } })).status()).toBe(401);
  expect((await callTool(request, tokens.refresh_token, "get_inbox")).status()).toBe(401);
  const stored = await sql`select token_hash from oauth_tokens t join oauth_grants g on g.id = t.grant_id join actors a on a.id = g.actor_id where a.handle = ${agent.handle}`;
  expect(stored.map((r) => r.token_hash).sort()).toEqual([hash(tokens.access_token), hash(tokens.refresh_token)].sort());

  await sql`update actors set active = false where handle = ${agent.handle}`;
  expect((await callTool(request, tokens.access_token, "get_inbox")).status()).toBe(401);
  expect((await token(request, refresh(tokens.refresh_token))).status()).toBe(400);
});

test("bad token requests get OAuth errors, never a crash", async ({ request, baseURL }) => {
  const cases: [Record<string, string>, string][] = [
    [{}, "invalid_request"],
    [{ grant_type: "authorization_code", client_id: "nope" }, "invalid_client"],
    [{ grant_type: "client_credentials", client_id: "claude" }, "unsupported_grant_type"],
    [{ grant_type: "authorization_code", client_id: "claude" }, "invalid_request"],
    [{ grant_type: "refresh_token", client_id: "claude" }, "invalid_request"],
    [{ grant_type: "refresh_token", client_id: "claude", refresh_token: "x\u0000y" }, "invalid_grant"],
    [{ grant_type: "refresh_token", client_id: "claude", refresh_token: "x", resource: "https://other.example/api/mcp" }, "invalid_target"],
    [{ grant_type: "refresh_token", client_id: "claude", refresh_token: "x", resource: `${baseURL}/api/mcp` }, "invalid_grant"],
  ];
  for (const [form, error] of cases) {
    const res = await token(request, form);
    expect(res.status(), JSON.stringify(form)).toBe(400);
    expect(await res.json()).toMatchObject({ error });
  }
});

test("the connect screen can report back to the window that opened it, and other pages stay cut off", async ({ request, playwright, baseURL }) => {
  const policy = async (path: string, from = request) => (await from.get(path, { maxRedirects: 0 })).headers()["cross-origin-opener-policy"];
  const { url } = startSignIn(baseURL!);
  expect(await policy(url)).toBe("unsafe-none");
  const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  expect(await policy(url, signedOut)).toBe("unsafe-none");
  expect(await policy(`/login?next=${encodeURIComponent(url)}`, signedOut)).toBe("unsafe-none");
  expect(await policy("/login", signedOut)).toBe("same-origin");
  expect(await policy("/login?next=%2Fsettings", signedOut)).toBe("same-origin");
  expect(await policy("/settings")).toBe("same-origin");
  await signedOut.dispose();
});

test("an app that signed in shares its agent's limit of requests a minute, and keeps working after the key's last day", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Busy App");
  const { tokens } = await signInApp(page, request, baseURL!, agent.handle);
  await sql`update api_keys set expires_at = now() - interval '1 day' where actor_id = (select id from actors where handle = ${agent.handle})`;
  expect((await request.get("/api/v1/me", { headers: agent.headers })).status()).toBe(401);
  expect((await callTool(request, tokens.access_token, "get_inbox")).status()).toBe(200);

  // A list of messages counts as that many requests here too.
  await sql`update request_counts set count = ${REQUESTS_PER_MINUTE - 2}, started_at = now() where actor_id = (select id from actors where handle = ${agent.handle})`;
  const ping = { jsonrpc: "2.0", method: "ping" };
  const list = await request.post("/api/mcp", {
    headers: { authorization: `Bearer ${tokens.access_token}`, accept: "application/json, text/event-stream" },
    data: [1, 2, 3].map((id) => ({ ...ping, id })),
  });
  expect(list.status()).toBe(429);

  await sql`update request_counts set count = ${REQUESTS_PER_MINUTE}, started_at = now() where actor_id = (select id from actors where handle = ${agent.handle})`;
  const refused = await callTool(request, tokens.access_token, "get_inbox");
  expect(refused.status()).toBe(429);
  expect(Number(refused.headers()["retry-after"])).toBeGreaterThan(0);
});

test("revoking one of Tyler's devices cancels an approval that may have been made on it", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Lost Phone");
  const start = startSignIn(baseURL!);
  const { code } = await approve(page, start.url, agent.handle);
  const signedIn = await request.post("/api/device", { data: { password: TEST_PASSWORD, name: unique("Lost iPhone") } });
  const { device } = (await signedIn.json()) as { device: { name: string } };
  await page.goto("/settings");
  await page.getByRole("button", { name: `Revoke ${device.name}` }).click();
  await expect(page.getByTestId("owner-device").filter({ hasText: device.name })).toHaveCount(0);
  const late = await token(request, { grant_type: "authorization_code", client_id: "claude", redirect_uri: CLAUDE, code, code_verifier: start.verifier });
  expect(await late.json()).toMatchObject({ error: "invalid_grant" });
});

test("signing out everywhere cancels an approval the app hasn't picked up, and leaves connected apps alone", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "On Its Way");
  const { tokens } = await signInApp(page, request, baseURL!, agent.handle);
  const start = startSignIn(baseURL!);
  const { code } = await approve(page, start.url, agent.handle);

  // The other tests share a session from before this, so the cut-off is long ago and goes away again.
  process.env.DATABASE_URL = TEST_DB;
  await signOutEverywhere(0);
  await sql`delete from server_settings where name = 'sessions_cutoff'`;
  const late = await token(request, { grant_type: "authorization_code", client_id: "claude", redirect_uri: CLAUDE, code, code_verifier: start.verifier });
  expect(await late.json()).toMatchObject({ error: "invalid_grant" });
  expect((await callTool(request, tokens.access_token, "get_inbox")).status()).toBe(200);
});

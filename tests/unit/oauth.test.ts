import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { clientForRedirects, isOurResource, originOf, pkceMatches, readAuthorizeRequest } from "@/lib/oauth";

const ORIGIN = "https://orchestra.example";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const challenge = createHash("sha256").update("v".repeat(43)).digest("base64url");
const good = {
  response_type: "code",
  client_id: "claude",
  redirect_uri: CLAUDE,
  state: "s t&1",
  code_challenge: challenge,
  code_challenge_method: "S256",
  resource: `${ORIGIN}/api/mcp`,
};
const read = (changes: Record<string, string | undefined> = {}) => {
  const all = Object.entries({ ...good, ...changes }).filter((e): e is [string, string] => e[1] !== undefined);
  return readAuthorizeRequest(new URLSearchParams(all), ORIGIN);
};

describe("which app is asking", () => {
  it.each([
    [CLAUDE, "claude"],
    ["https://claude.com/api/mcp/auth_callback", "claude"],
    ["http://localhost:3118/callback", "local-app"],
    ["http://127.0.0.1:9/oauth/callback", "local-app"],
    ["http://[::1]:9/callback", "local-app"],
  ])("knows %s", (uri, id) => expect(clientForRedirects([uri])?.id).toBe(id));

  it.each([
    "https://evil.example/api/mcp/auth_callback",
    "https://claude.ai.evil.example/api/mcp/auth_callback",
    "https://claude.ai/api/mcp/auth_callback?next=evil",
    "https://claude.ai/api/mcp/auth_callback/",
    "https://claude.ai@evil.example/api/mcp/auth_callback",
    "http://claude.ai/api/mcp/auth_callback",
    "https://localhost/callback",
    "http://localhost.evil.example/callback",
    "http://localhost@evil.example/callback",
    "http://user@localhost/callback",
    "http://localhost/callback#x",
    "http://localhost/callback#",
    "http://localhost/callback\u0000",
    "http://localhost/callback%00",
    "javascript:alert(1)",
    "",
  ])("refuses %s", (uri) => {
    expect(clientForRedirects([uri])).toBeUndefined();
    expect(read({ redirect_uri: uri }).kind).toBe("stop");
    expect(read({ client_id: "local-app", redirect_uri: uri }).kind).toBe("stop");
  });

  it("doesn't let one app use another's address, or mix them", () => {
    expect(clientForRedirects([])).toBeUndefined();
    expect(clientForRedirects([CLAUDE, "http://localhost/callback"])).toBeUndefined();
    expect(read({ redirect_uri: "http://localhost/callback" }).kind).toBe("stop");
    expect(read({ client_id: "local-app" }).kind).toBe("stop");
  });
});

describe("the link an app opens", () => {
  it("is read when all is well, with or without a resource", () => {
    expect(read()).toMatchObject({ kind: "ok", request: { client: { id: "claude" }, redirectUri: CLAUDE, state: "s t&1", codeChallenge: challenge } });
    expect(read({ resource: undefined }).kind).toBe("ok");
  });

  it.each([
    ["unsupported_response_type", { response_type: "token" }],
    ["invalid_request", { code_challenge: undefined }],
    ["invalid_request", { code_challenge_method: "plain" }],
    ["invalid_request", { code_challenge_method: undefined }],
    ["invalid_target", { resource: "https://other.example/api/mcp" }],
  ])("goes back to the app with %s for %j", (error, changes) => {
    const result = read(changes);
    if (result.kind !== "return") throw new Error(result.kind);
    const url = new URL(result.url);
    expect(url.origin + url.pathname).toBe(CLAUDE);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ error, state: "s t&1", iss: ORIGIN });
  });

  it("goes nowhere if the app is unknown or a value is repeated", () => {
    expect(read({ client_id: "nope" }).kind).toBe("stop");
    const twice = new URLSearchParams(good);
    twice.append("redirect_uri", CLAUDE);
    expect(readAuthorizeRequest(twice, ORIGIN).kind).toBe("stop");
  });
});

it("checks the PKCE verifier", () => {
  expect(pkceMatches("v".repeat(43), challenge)).toBe(true);
  expect(pkceMatches("w".repeat(43), challenge)).toBe(false);
  expect(pkceMatches("v", createHash("sha256").update("v").digest("base64url"))).toBe(false); // too short to be safe
});

it("accepts the ways an app may write this server's address, and no other server", () => {
  for (const ok of [null, "", `${ORIGIN}/api/mcp`, `${ORIGIN}/api/mcp/`, "HTTPS://Orchestra.Example/api/mcp"]) expect(isOurResource(ok, ORIGIN), String(ok)).toBe(true);
  for (const no of [ORIGIN, `${ORIGIN}/api/v1`, "https://other.example/api/mcp", "nonsense"]) expect(isOurResource(no, ORIGIN), no).toBe(false);
});

it("uses the address the request came in on", () => {
  expect(originOf(new Headers({ host: "a.example" }))).toBe("https://a.example");
  expect(originOf(new Headers({ host: "localhost:3000" }))).toBe("http://localhost:3000");
  expect(originOf(new Headers({ host: "inner", "x-forwarded-host": "b.example, inner", "x-forwarded-proto": "https,http" }))).toBe("https://b.example");
});

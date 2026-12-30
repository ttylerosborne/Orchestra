import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { b64url, createSessionToken, hmac, issuedAfter, readSession, verifySessionToken, SESSION_DAYS } from "@/lib/session";

beforeAll(() => {
  process.env.SESSION_SECRET = "unit-test-secret";
});

describe("session tokens", () => {
  it("accepts a fresh token", async () => {
    expect(await verifySessionToken(await createSessionToken())).toBe(true);
  });
  it("rejects an expired token", async () => {
    const old = await createSessionToken(Date.now() - (SESSION_DAYS + 1) * 86400_000);
    expect(await verifySessionToken(old)).toBe(false);
  });
  it("rejects a tampered payload", async () => {
    const [, sig] = (await createSessionToken()).split(".");
    const forged = btoa(JSON.stringify({ sub: "owner", exp: Date.now() + 1e12 })).replace(/=+$/, "");
    expect(await verifySessionToken(`${forged}.${sig}`)).toBe(false);
  });
  it("rejects a token signed with another secret", async () => {
    const token = await createSessionToken();
    process.env.SESSION_SECRET = "other";
    expect(await verifySessionToken(token)).toBe(false);
    process.env.SESSION_SECRET = "unit-test-secret";
  });
  it("rejects garbage", async () => {
    for (const t of [undefined, "", "abc", "a.b.c", "."]) expect(await verifySessionToken(t)).toBe(false);
  });
});

describe("sign out everywhere", () => {
  it("refuses a token made before the cut-off, or at the same moment, and accepts a later one", async () => {
    const cutoff = Date.now() - 1000;
    const issued = async (at: number) => (await readSession(await createSessionToken(at)))!.issuedAt;
    expect(issuedAfter(await issued(cutoff - 1), cutoff)).toBe(false);
    expect(issuedAfter(await issued(cutoff), cutoff)).toBe(false);
    expect(issuedAfter(await issued(cutoff + 1), cutoff)).toBe(true);
    expect(issuedAfter(await issued(cutoff - 1), null)).toBe(true);
  });
  it("works out the time of a token from before tokens carried one", async () => {
    const made = Date.now() - 5000;
    const payload = b64url(new TextEncoder().encode(JSON.stringify({ sub: "owner", exp: made + SESSION_DAYS * 86400_000 })));
    expect(await readSession(`${payload}.${await hmac(payload)}`)).toEqual({ issuedAt: made, deviceId: null });
  });
  it("gives no time for a forged or expired token", async () => {
    const token = await createSessionToken();
    expect(await readSession(`${token}x`)).toBeNull();
    expect(await readSession(await createSessionToken(Date.now() - (SESSION_DAYS + 1) * 86400_000))).toBeNull();
  });
});

describe("a session made by a signed-in device", () => {
  it("says which device, and nobody can change that", async () => {
    const at = Date.now();
    const token = await createSessionToken(at, "device-1");
    expect(await readSession(token)).toEqual({ issuedAt: at, deviceId: "device-1" });
    const [payload, sig] = token.split(".");
    const without = b64url(new TextEncoder().encode(atob(payload).replace(',"device":"device-1"', "")));
    expect(without).not.toBe(payload);
    expect(await readSession(`${without}.${sig}`)).toBeNull();
  });
});

describe("the session cookie", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  const load = async (env: string, e2e: string) => {
    vi.stubEnv("NODE_ENV", env);
    vi.stubEnv("E2E", e2e);
    vi.resetModules();
    return import("@/lib/session");
  };
  it("is tied to this one site when live, with everything a __Host- cookie needs", async () => {
    const live = await load("production", "");
    expect(live.SESSION_COOKIE).toBe("__Host-orchestra_session");
    expect(live.SESSION_COOKIE_OPTIONS).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  });
  it("has a plain name where there is no https", async () => {
    for (const [env, e2e] of [["development", ""], ["production", "1"]]) {
      const local = await load(env, e2e);
      expect(local.SESSION_COOKIE).toBe("orchestra_session");
      expect(local.SESSION_COOKIE_OPTIONS.secure).toBe(false);
    }
  });
});

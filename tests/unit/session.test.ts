import { beforeAll, describe, expect, it } from "vitest";
import { createSessionToken, verifySessionToken, SESSION_DAYS } from "@/lib/session";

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

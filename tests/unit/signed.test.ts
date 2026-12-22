import { beforeAll, describe, expect, it } from "vitest";
import { verifySessionToken } from "@/lib/session";
import { readToken, signToken } from "@/lib/signed";

beforeAll(() => {
  process.env.SESSION_SECRET = "unit-test-secret";
});

describe("signed tokens", () => {
  it("round-trips data, accents included", async () => {
    expect(await readToken("upload", await signToken("upload", { filename: "Résumé.pdf" }, 60))).toMatchObject({ filename: "Résumé.pdf" });
  });
  it("rejects an expired token", async () => {
    expect(await readToken("upload", await signToken("upload", {}, 60, Date.now() - 61_000))).toBeNull();
  });
  it("rejects a token made for something else", async () => {
    expect(await readToken("local-file", await signToken("upload", {}, 60))).toBeNull();
  });
  it("can't be used as a sign-in session", async () => {
    expect(await verifySessionToken(await signToken("upload", { sub: "owner" }, 60))).toBe(false);
  });
  it("rejects garbage", async () => {
    for (const t of ["", "abc", "a.b", "."]) expect(await readToken("upload", t)).toBeNull();
  });
});

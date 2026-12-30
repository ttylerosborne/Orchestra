import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/next-path";

describe("where sign-in sends you next", () => {
  it("keeps a path inside Orchestra", () => {
    expect(safeNextPath("/settings")).toBe("/settings");
    expect(safeNextPath("/lists/abc?filter=due#top")).toBe("/lists/abc?filter=due#top");
  });
  it("goes home when there is nothing to go to", () => {
    for (const next of [undefined, null, ""]) expect(safeNextPath(next)).toBe("/");
  });
  it("never leaves for another site", () => {
    const elsewhere = [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\\/evil.example",
      "\\\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/a\\..\\..\\evil.example",
      "javascript:alert(1)",
      "evil.example",
      "/.//evil.example/x",
      "/a/..//evil.example/x",
      "/%2e//evil.example/x",
    ];
    for (const next of elsewhere) expect(safeNextPath(next), next).toBe("/");
  });
});

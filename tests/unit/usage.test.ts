import { describe, expect, it } from "vitest";
import { FREE_LIMITS, measure } from "@/lib/usage";

describe("free plan usage", () => {
  it.each([
    [0, 0, "ok"],
    [799, 79, "ok"],
    [800, 80, "warning"],
    [999, 99, "warning"],
    [1000, 100, "full"],
    [1500, 150, "full"],
  ])("%i of 1000 is %i percent, %s", (used, percent, level) => {
    expect(measure(used, 1000)).toEqual({ used_bytes: used, limit_bytes: 1000, percent, level });
  });
  it("has the free plan's limits", () => {
    expect(FREE_LIMITS).toEqual({ files: 1_000_000_000, database: 500_000_000 });
  });
});

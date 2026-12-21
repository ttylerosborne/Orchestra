import { describe, expect, it } from "vitest";
import { formatDue, todayInOwnerTz } from "@/lib/dates";
import { shiftDate } from "@/lib/repo";

describe("dates", () => {
  it("labels nearby due dates", () => {
    expect(formatDue("2026-12-21", "2026-12-21")).toBe("Today");
    expect(formatDue("2026-12-22", "2026-12-21")).toBe("Tomorrow");
    expect(formatDue("2026-12-20", "2026-12-21")).toBe("Yesterday");
    expect(formatDue("2026-12-24", "2026-12-21")).toBe("Thu, Dec 24");
    expect(formatDue("2027-02-01", "2026-12-21")).toBe("Feb 1, 2027");
  });
  it("uses the owner's time zone for today", () => {
    // 03:00 UTC on Dec 21 is still Dec 20 in New York.
    expect(todayInOwnerTz(new Date("2026-12-21T03:00:00Z"))).toBe("2026-12-20");
  });
  it("shifts dates across month ends", () => {
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
  });
});

import { describe, expect, it } from "vitest";
import { endOfWeek } from "@/lib/dates";
import { parseTaskFilters, quickAddDefaults, taskFiltersHref } from "@/lib/task-filters";

describe("task filters", () => {
  it("round-trips through the URL", () => {
    const filters = { priority: "high", due: "week" } as const;
    const href = taskFiltersHref("/lists/1", filters);
    expect(href).toBe("/lists/1?priority=high&due=week");
    expect(parseTaskFilters(Object.fromEntries(new URL(href, "http://x").searchParams))).toEqual(filters);
    expect(taskFiltersHref("/lists/1", {})).toBe("/lists/1");
  });
  it("ignores values it doesn't know", () => {
    expect(parseTaskFilters({ priority: "someday", due: ["today", "week"] })).toEqual({ priority: undefined, due: undefined });
  });
  it("gives a new task what the filters ask for", () => {
    const today = "2026-12-22";
    expect(quickAddDefaults({}, today)).toMatchObject({ priority: undefined, dueDate: undefined, placeholder: "Add a task" });
    expect(quickAddDefaults({ priority: "urgent", due: "today" }, today)).toMatchObject({
      priority: "urgent",
      dueDate: today,
      placeholder: "Add an urgent priority task due today",
    });
    expect(quickAddDefaults({ priority: "none", due: "none" }, today)).toMatchObject({ priority: undefined, dueDate: undefined });
    expect(quickAddDefaults({ due: "overdue" }, today).hint).toContain("won't show under Overdue");
  });
  it("ends the week on Sunday", () => {
    expect(endOfWeek("2026-12-21")).toBe("2026-12-27"); // Monday
    expect(endOfWeek("2026-12-26")).toBe("2026-12-27"); // Saturday
    expect(endOfWeek("2026-12-27")).toBe("2026-12-27"); // Sunday
    expect(endOfWeek("2026-12-28")).toBe("2027-01-03"); // across the year end
  });
});

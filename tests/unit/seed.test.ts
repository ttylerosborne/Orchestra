import { describe, expect, it, test, vi } from "vitest";
import { PRIORITIES, STATUSES } from "@/lib/schemas";
import { AGENTS, DOCS, LISTS, MESSAGES, REQUESTS, TASKS } from "../../scripts/seed/data";
import { fillIn, reasonNotToSeed, toDate } from "../../scripts/seed/plan";

describe("which databases may be seeded", () => {
  it.each(["postgres://postgres:postgres@localhost:5432/orchestra_dev", "postgresql://me@127.0.0.1/orchestra"])(
    "allows %s",
    (url) => expect(reasonNotToSeed(url)).toBeNull(),
  );

  it.each([
    ["a hosted database", "postgres://postgres.abc:secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres"],
    ["a name that only starts like this computer", "postgres://me@localhost.example.com/orchestra"],
    ["localhost as the user", "postgres://localhost@db.example.com/orchestra"],
    ["another host in the query", "postgres://me@localhost/orchestra?host=db.example.com"],
    ["several hosts", "postgres://me@localhost:5432,db.example.com:5432/orchestra"],
    ["no address", undefined],
    ["an empty address", ""],
  ])("refuses %s", (_, url) => expect(reasonNotToSeed(url)).toEqual(expect.any(String)));

  it("never repeats the address, which holds a password", () => {
    expect(reasonNotToSeed("postgres://me:hunter2@db.example.com/orchestra")).not.toContain("hunter2");
  });
});

describe("times", () => {
  it("reads a day and time in the owner's zone, in winter and in summer", () => {
    expect(toDate([1, "09:30"], new Date("2026-01-15T18:00:00Z")).toISOString()).toBe("2026-01-14T14:30:00.000Z");
    expect(toDate([1, "09:30"], new Date("2026-07-15T18:00:00Z")).toISOString()).toBe("2026-07-14T13:30:00.000Z");
  });

  it("counts days from the owner's today, not from the day in UTC", () => {
    expect(toDate([1, "09:30"], new Date("2026-01-16T03:00:00Z")).toISOString()).toBe("2026-01-14T14:30:00.000Z");
  });

  it("reads a number as minutes ago", () => {
    expect(toDate(90, new Date("2026-01-15T18:00:00Z")).toISOString()).toBe("2026-01-15T16:30:00.000Z");
  });
});

it("fills in links and the owner's handle", () => {
  const numberOf = vi.fn((type: string) => (type === "doc" ? 3 : 12));
  expect(fillIn("@{owner} see {shed-paint} and {doc:shed-plan}", "sam", numberOf)).toBe("@sam see #12 and [[doc:3]]");
  expect(numberOf.mock.calls).toEqual([["task", "shed-paint"], ["doc", "shed-plan"]]);
});

describe("the demo workspace", () => {
  const live = TASKS.filter((t) => !t.log?.some(([, , what]) => what === "DELETE"));
  const last = (t: (typeof TASKS)[number]) => {
    const now = { status: "todo", priority: t.priority ?? null };
    for (const [, , what] of t.log ?? []) {
      if (what === "CLAIM") now.status = "doing";
      else if (typeof what === "object") Object.assign(now, what);
    }
    return now;
  };

  it("has about 40 tasks, with subtasks, comments and one in the trash", () => {
    expect(live.length).toBeGreaterThanOrEqual(38);
    expect(live.length).toBeLessThanOrEqual(45);
    expect(live.filter((t) => t.under).length).toBeGreaterThanOrEqual(5);
    expect(TASKS.flatMap((t) => t.log ?? []).filter(([, , what]) => typeof what === "string" && what !== "DELETE" && what !== "CLAIM").length).toBeGreaterThanOrEqual(10);
    expect(TASKS.length - live.length).toBe(1);
  });

  test.each(STATUSES.flatMap((s) => [...PRIORITIES, null].map((p) => [s, p] as const)))("has a task that is %s with priority %s", (status, priority) => {
    expect(live.map(last)).toContainEqual(expect.objectContaining({ status, priority }));
  });

  it("has two agents, who both do some of the work", () => {
    expect(AGENTS).toHaveLength(2);
    for (const { handle } of AGENTS) {
      expect(TASKS.some((t) => t.by === handle)).toBe(true);
      expect(MESSAGES.some((m) => m.by === handle)).toBe(true);
    }
  });

  it("has nothing in it that looks like a real contact detail or key", () => {
    const all = JSON.stringify([LISTS, TASKS, DOCS, MESSAGES, REQUESTS]);
    expect(all).not.toMatch(/[\w.]+@[\w-]+\.\w+|https?:|\d{3}[-. ]\d{3,4}[-. ]\d{4}|orc_/);
    expect(all).not.toContain("—");
  });
});

import { readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { judge, publicHealth } from "@/lib/health";

const now = new Date("2026-12-29T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
const well = { applied: ["001.sql", "002.sql"], backup_at: hoursAgo(10), pending: 1, stuck: 0, failed: 2, errors_last_day: 5 };
const look = (change: Partial<typeof well> | { backup_at: null }) => judge({ ...well, ...change }, ["001.sql", "002.sql"], now);

test("is well when nothing is missing, late or stuck", () => {
  expect(look({})).toMatchObject({ ok: true, missing_migrations: [], backup: { state: "ok" } });
  expect(look({ applied: [...well.applied, "003.sql"] }).ok, "a newer database is fine").toBe(true);
});

test("each thing that should worry Tyler makes it unwell", () => {
  expect(look({ applied: ["001.sql"] })).toMatchObject({ ok: false, missing_migrations: ["002.sql"] });
  expect(look({ backup_at: hoursAgo(37) })).toMatchObject({ ok: false, backup: { state: "late" } });
  expect(look({ stuck: 1 }).ok).toBe(false);
});

test("no backup yet is shown, but is not a failure", () => {
  expect(look({ backup_at: null })).toMatchObject({ ok: true, backup: { state: "none", last_at: null } });
});

test("the public answer has no numbers, names or dates", () => {
  const answer = publicHealth(look({ applied: [], stuck: 3 }));
  expect(answer).toEqual({ ok: false, checks: { database: "ok", migrations: "behind", backup: "ok", deliveries: "stuck" } });
  expect(JSON.stringify(answer)).not.toMatch(/\d/);
  expect(publicHealth(null)).toMatchObject({ ok: false, checks: { database: "down" } });
});

test("next.config.ts builds in every migration", async () => {
  const { default: config } = await import("../../next.config");
  expect(config.env!.MIGRATIONS!.split(",").sort()).toEqual(readdirSync("db/migrations").sort());
});

test("a backup time that can't be read, or is in the future, counts as late instead of breaking", () => {
  for (const backup_at of ["", "yesterday", "1767009600", "2026-12-29T03:00:00+00", "2099-01-01T00:00:00Z"]) {
    expect(look({ backup_at }), backup_at).toMatchObject({ ok: false, backup: { state: "late" } });
  }
});

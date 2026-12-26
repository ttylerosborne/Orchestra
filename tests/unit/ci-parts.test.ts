import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";

// CI names each Playwright project and each part of it by hand, so check that nothing is left out.
vi.stubEnv("E2E_SKIP_WEBKIT", ""); // may be set in a cloud container, but CI never skips the iPhone
const { default: config } = await import("../../playwright.config");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const parts = [...ci.matchAll(/^ *- \{ project: ([\w-]+), shard: (\d+)\/(\d+),/gm)].map(([, project, part, of]) => ({
  project,
  part: Number(part),
  of: Number(of),
}));
// Setup projects run by themselves in every part that depends on them.
const setups = new Set(config.projects!.flatMap((p) => p.dependencies ?? []));
const projects = config.projects!.map((p) => p.name!).filter((name) => !setups.has(name));

test("CI runs every Playwright project, and no unknown ones", () => {
  expect([...new Set(parts.map((p) => p.project))].sort()).toEqual([...projects].sort());
});

test.each(projects)("CI runs every part of %s once", (project) => {
  const mine = parts.filter((p) => p.project === project);
  const of = mine[0]?.of ?? 0;
  expect(mine.map((p) => p.of)).toEqual(mine.map(() => of));
  expect(mine.map((p) => p.part).sort((a, b) => a - b)).toEqual(Array.from({ length: of }, (_, i) => i + 1));
  expect(of).toBeGreaterThan(0);
});

test("each CI job runs the part it is named after", () => {
  const runs = [...ci.matchAll(/^ *- run: (npx playwright test.*)$/gm)].map(([, command]) => command);
  expect(runs).toEqual(["npx playwright test --project=${{ matrix.project }} --shard=${{ matrix.shard }}"]);
});

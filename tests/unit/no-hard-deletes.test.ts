import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

it("no app code deletes rows from tasks, comments or lists", () => {
  const src = path.resolve(__dirname, "../../src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  expect(files.length).toBeGreaterThan(20);
  const offenders = files.filter((f) => /(delete\s+from|truncate(\s+table)?)\s+(only\s+)?"?(tasks|comments|lists)\b/i.test(readFileSync(path.join(src, f), "utf8")));
  expect(offenders).toEqual([]);
});

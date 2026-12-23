import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { CHANGE_TYPES } from "@/lib/schemas";

it("everything that leaves history is in the change feed", () => {
  const dir = path.resolve(__dirname, "../../db/migrations");
  const sql = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "utf8")).join("\n");
  const logged = new Set([...sql.matchAll(/execute function log_activity\('(\w+)'\)/g)].map((m) => m[1]));
  logged.delete("mention"); // comes back as a change to its message
  expect([...logged].sort()).toEqual([...CHANGE_TYPES].sort());
});

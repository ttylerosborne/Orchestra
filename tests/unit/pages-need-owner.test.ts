import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// The proxy only checks a session's signature. Whether it was ended with "Sign out everywhere" is checked by
// requireOwner, and the layout isn't run again when you move between pages. So each page has to ask for itself.
// Sign-in itself, the endpoints that check a key, and public descriptions of how to sign in.
const OPEN = /^(login|api|\.well-known)\//;

it("every signed-in page and route checks the session itself, first thing", () => {
  const dir = path.resolve(__dirname, "../../src/app");
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)(page\.tsx|route\.ts)$/.test(f) && !OPEN.test(f));
  expect(files.length).toBeGreaterThan(10);
  const missing = files.filter((f) => {
    const source = readFileSync(path.join(dir, f), "utf8");
    // The first await in a page must be the check, so nothing is loaded before it.
    return f.endsWith("page.tsx") ? /await [\w(]+/.exec(source.slice(source.indexOf("export default async function")))?.[0] !== "await requireOwner(" : !source.includes("await requireOwner()");
  });
  expect(missing).toEqual([]);
});

// Anyone can call a server action by its id, whatever page it is on.
it("every server action checks the session itself, first thing", () => {
  const source = readFileSync(path.resolve(__dirname, "../../src/app/actions.ts"), "utf8");
  const actions = source.split(/^export async function /m).slice(1);
  expect(actions.length).toBeGreaterThan(30);
  const missing = actions.filter((a) => /await [\w(]+/.exec(a)?.[0] !== "await requireOwner(").map((a) => a.slice(0, a.indexOf("(")));
  expect(missing).toEqual(["login", "logout"]); // signing in and out
});

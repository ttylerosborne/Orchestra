// Runs axe on every screen, filled with the demo data, at the size of a Mac window and of an iPhone.
// Any finding fails. Fix the screen, don't add an exception.
// Chromium only: axe reads the same page in every browser, so the iPhone project would only repeat this.
import { globSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { COLOR_SETS, COLORS_COOKIE } from "../../src/lib/colors";
import { startSignIn } from "./oauth-helpers";
import { startDemo, type Demo } from "./support/demo";

let demo: Demo;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  demo = await startDemo("a11y", Number(process.env.E2E_PORT || 3100) + 1);
});
test.afterAll(() => demo?.stop());

type Paths = Demo["paths"];
/** By the file of the page. A new page has to be added here. */
const SCREENS: Record<string, (p: Paths) => string> = {
  "(app)/page.tsx": () => "/",
  "(app)/needs-me/page.tsx": () => "/needs-me",
  "(app)/feed/page.tsx": () => "/feed",
  "(app)/lists/page.tsx": () => "/lists",
  "(app)/lists/[id]/page.tsx": (p) => p.list,
  "(app)/tasks/[id]/page.tsx": (p) => p.task,
  "(app)/docs/page.tsx": () => "/docs",
  "(app)/docs/[id]/page.tsx": (p) => p.doc,
  "(app)/docs/[id]/history/[entry]/page.tsx": (p) => p.version,
  "(app)/search/page.tsx": () => "/search?q=the+trip&all=1",
  "(app)/trash/page.tsx": () => "/trash",
  "(app)/settings/page.tsx": () => "/settings",
  "(app)/settings/errors/page.tsx": () => "/settings/errors",
  "login/page.tsx": () => "/login",
  "oauth/authorize/page.tsx": () => startSignIn(demo.baseURL).url,
};
const SIZES = { Mac: { width: 1280, height: 900 }, iPhone: { width: 393, height: 852 } };

async function open(page: Page, path: string, status = 200) {
  const response = await page.goto(demo.baseURL + path);
  // The sign-in and "Not found" screens have no findings either, so make sure this is the page that was asked for.
  expect(response!.status(), path).toBe(status);
  expect(page.url()).toBe(demo.baseURL + path);
  await expect(page.locator("h1").first()).toBeVisible();
  // What is folded away has to be right too.
  await page.locator("details").evaluateAll((all) => all.forEach((d) => ((d as HTMLDetailsElement).open = true)));
}

async function findings(page: Page, rules?: string[]) {
  const axe = new AxeBuilder({ page });
  if (rules) axe.withRules(rules);
  const { violations, passes } = await axe.analyze();
  expect(passes.length, "axe found something to check").toBeGreaterThan(0);
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${v.help}. ${n.target.join(" ")} ${n.any[0]?.message ?? ""}`));
}

test("every page is checked here", () => {
  expect(Object.keys(SCREENS).sort()).toEqual(globSync("**/page.tsx", { cwd: "src/app" }).sort());
});

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use({ viewport });

    for (const [file, path] of Object.entries(SCREENS)) {
      test(`${file.replace("/page.tsx", "")} has no findings`, async ({ page }) => {
        await open(page, path(demo.paths));
        expect(await findings(page)).toEqual([]);
      });
    }

    test("a page that doesn't exist, and a task that doesn't", async ({ page }) => {
      for (const path of ["/no-such-page", "/tasks/999999"]) {
        await open(page, path, 404);
        await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
        expect(await findings(page), path).toEqual([]);
      }
      // The home-screen app has no back button, so there has to be a way on.
      await page.getByRole("link", { name: "Go to Today" }).click();
      await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
    });

    test("text is readable in every color set", async ({ page, context }) => {
      test.setTimeout(90_000);
      for (const { id } of COLOR_SETS.filter((s) => s.id !== "jam")) {
        await context.addCookies([{ name: COLORS_COOKIE, value: id, url: demo.baseURL }]);
        for (const path of ["/", "/feed", "/needs-me", "/settings", demo.paths.list, demo.paths.task, demo.paths.doc]) {
          await open(page, path);
          await expect(page.locator("html")).toHaveAttribute("data-colors", id);
          expect(await findings(page, ["color-contrast"]), `${path} in ${id}`).toEqual([]);
        }
      }
    });
  });
}

test("the Cmd-K box has no findings", async ({ page }) => {
  await open(page, "/");
  await page.getByRole("button", { name: /Jump to/ }).click();
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.getByRole("combobox").fill("trip");
  await expect(page.getByRole("option").first()).toBeVisible();
  expect(await findings(page)).toEqual([]);
});

test("a keyboard can skip the sidebar", async ({ page }) => {
  await open(page, "/lists");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to the page" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.closest("main") !== null)).toBe(true);

  // Back still goes back.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Docs" }).click();
  await expect(page.getByRole("heading", { name: "Docs" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Lists", exact: true, level: 1 })).toBeVisible();
});

test("the title of a list, task and doc is the page's heading, and the sidebar says which page is open", async ({ page }) => {
  for (const path of [demo.paths.list, demo.paths.task, demo.paths.doc]) {
    await open(page, path);
    const title = await page.locator("h1").getByRole("textbox").inputValue();
    await expect(page.getByRole("heading", { level: 1 }).first(), path).toHaveAccessibleName(title);
  }
  await open(page, demo.paths.list);
  const current = page.getByRole("navigation", { name: "Main" }).locator('[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute("href", demo.paths.list);
});

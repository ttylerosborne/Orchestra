import { expect, test, type Locator, type Page } from "@playwright/test";
import { addTask, createList, nyDate, openTask, unique } from "./helpers";

test.skip(({ isMobile }) => !isMobile, "phone only");

/** Moves a finger over something in small steps, the way a real one does. */
async function drag(target: Locator, dx: number, dy: number, { from, letGo = true }: { from?: number; letGo?: boolean } = {}) {
  const box = (await target.boundingBox())!;
  const x = from ?? box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const at = (part: number) => [{ identifier: 1, clientX: x + dx * part, clientY: y + dy * part }];
  await target.dispatchEvent("touchstart", { touches: at(0), changedTouches: at(0), targetTouches: at(0) });
  for (const part of [0.1, 0.4, 0.7, 1]) await target.dispatchEvent("touchmove", { touches: at(part), changedTouches: at(part), targetTouches: at(part) });
  if (letGo) await target.dispatchEvent("touchend", { touches: [], changedTouches: at(1), targetTouches: [] });
}

async function listWithTask(page: Page) {
  const listId = await createList(page, unique("Swipe"));
  await addTask(page, "Swipe me");
  return { listId, row: page.getByTestId("task-row").filter({ hasText: "Swipe me" }), title: page.getByRole("link", { name: "Swipe me" }) };
}

test("swipe a task right to finish it, and right again to undo", async ({ page }) => {
  const { row, title } = await listWithTask(page);
  await drag(title, 120, 5);
  const done = page.getByTestId("group-done");
  await expect(done).toBeVisible();
  await done.locator("summary").click();
  await drag(title, 120, 5);
  await expect(page.getByTestId("group-todo")).toContainText("Swipe me");
  await expect(row.getByRole("button", { name: 'Mark "Swipe me" done' })).toBeVisible();
});

test("swipe a task left for more: change its status and its date", async ({ page }) => {
  const { row, title } = await listWithTask(page);
  await drag(title, -120, 5);
  const sheet = page.getByRole("dialog", { name: 'More for "Swipe me"' });
  await sheet.getByRole("button", { name: "Tomorrow" }).click();
  await expect(sheet).toBeHidden();
  await expect(row).toContainText("Tomorrow");

  await drag(title, -120, 5);
  await expect(sheet.getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
  await sheet.getByRole("button", { name: "Doing" }).click();
  await expect(page.getByTestId("group-doing")).toContainText("Swipe me");

  await drag(title, -120, 5);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
  await title.tap();
  await expect(page.getByLabel("Due", { exact: true })).toHaveValue(nyDate(1));
});

test("a short swipe, a scroll and a swipe from the edge of the screen do nothing", async ({ page }) => {
  const { row, title } = await listWithTask(page);
  await page.waitForLoadState("networkidle");
  const saves: string[] = [];
  page.on("request", (r) => r.method() === "POST" && saves.push(r.url()));
  await drag(title, 60, 5);
  await drag(title, 60, 200);
  await drag(title, 200, 5, { from: 5 }); // the iPhone's own "go back"
  await drag(title, -60, 5);
  // One that does count goes last. A save by any of the others would have been sent before it.
  await drag(title, 120, 5);
  await expect(page.getByTestId("group-done")).toBeVisible();
  await expect(row).toBeHidden(); // folded away with the finished ones
  expect(saves).toHaveLength(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

const homeScreen = (page: Page) => page.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));

test("pull down to refresh, in the home-screen app", async ({ page, context }) => {
  await homeScreen(page);
  const listId = await createList(page, unique("Pull"));
  const middle = page.getByText("No tasks yet.");
  const other = await context.newPage();
  await other.goto(`/lists/${listId}`);
  await addTask(other, "Added elsewhere");

  // Not far enough, then far enough.
  await drag(middle, 0, 100);
  await expect(page.getByTestId("pull-to-refresh")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Added elsewhere" })).toHaveCount(0);
  await drag(middle, 0, 200, { letGo: false });
  await expect(page.getByTestId("pull-to-refresh")).toHaveText("Let go to refresh");
  await middle.dispatchEvent("touchend", { touches: [], changedTouches: [], targetTouches: [] });
  await expect(page.getByRole("link", { name: "Added elsewhere" })).toBeVisible();
  await expect(page.getByTestId("pull-to-refresh")).toHaveCount(0);
});

test("pulling down does not throw away notes that are being typed", async ({ page }) => {
  await homeScreen(page);
  await createList(page, unique("Pull"));
  await addTask(page, "With notes");
  await openTask(page, "With notes");
  await page.getByLabel("Notes", { exact: true }).fill("Half a thought");
  await drag(page.getByRole("heading", { name: "Notes", exact: true }), 0, 200);
  await expect(page.getByRole("alert").filter({ hasText: "Save what you're writing first" })).toBeVisible();
  await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("Half a thought");
});

test("in an app left open overnight, Today means today", async ({ page }) => {
  await page.clock.install();
  const { row, title } = await listWithTask(page);
  await page.clock.setFixedTime(Date.now() + 86400_000);
  await drag(title, -120, 5);
  await page.getByRole("dialog").getByRole("button", { name: "Today" }).click();
  // The server still has the day before, so to it this is tomorrow.
  await expect(row).toContainText("Tomorrow");
});

test("in Safari itself, pulling is left to the browser", async ({ page }) => {
  await createList(page, unique("Pull"));
  await drag(page.getByText("No tasks yet."), 0, 200, { letGo: false });
  await expect(page.getByTestId("pull-to-refresh")).toHaveCount(0);
});

import { expect, test } from "@playwright/test";
import { addTask, createList, openTask, unique } from "./helpers";

const alert = "You're offline, so that wasn't saved.";

test("the banner shows while offline, and goes away", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.getByTestId("offline")).toHaveCount(0);
  await context.setOffline(true);
  await expect(page.getByTestId("offline")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByTestId("offline")).toHaveCount(0);

  // The feed says it above its message box, where the banner would be in the way.
  await page.goto("/feed");
  await context.setOffline(true);
  await expect(page.getByText("You're offline. Messages won't send.")).toBeVisible();
  await expect(page.getByTestId("offline")).toHaveCount(0);
});

test("a task added offline is not lost: it says so, and the title is still there to send again", async ({ page, context }) => {
  await createList(page, unique("Offline"));
  await context.setOffline(true);
  const box = page.getByLabel("New task title");
  await box.fill("Buy milk");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: `"Buy milk": ${alert}` })).toBeVisible();
  await expect(box).toHaveValue("Buy milk");

  await context.setOffline(false);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("link", { name: "Buy milk" })).toBeVisible();
  await expect(box).toHaveValue("");
});

test("on a task, nothing that fails offline pretends to be saved, and typed text stays", async ({ page, context }) => {
  await createList(page, unique("Offline"));
  await addTask(page, "Paint the fence");
  await openTask(page, "Paint the fence");
  await context.setOffline(true);

  const status = page.getByLabel("Status", { exact: true });
  await status.selectOption("doing");
  const notice = page.getByRole("alert").filter({ hasText: alert });
  await expect(notice).toBeVisible();
  await expect(status).toHaveValue("todo");
  await notice.getByRole("button", { name: "Dismiss" }).click();

  await page.getByLabel("New comment").fill("Use the green paint");
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(notice).toBeVisible();
  await expect(page.getByLabel("New comment")).toHaveValue("Use the green paint");
  await notice.getByRole("button", { name: "Dismiss" }).click();

  await page.getByLabel("Notes").fill("Two coats");
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(notice).toBeVisible();
  await expect(page.getByLabel("Notes")).toHaveValue("Two coats");

  await context.setOffline(false);
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByTestId("comment")).toContainText("Use the green paint");
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByTestId("notes-view")).toContainText("Two coats");
  await status.selectOption("doing");
  await expect(page.getByTestId("history")).toContainText("set status to Doing");
});

test("a save that can't get through says so, also when the device thinks it is online", async ({ page }) => {
  await createList(page, unique("Offline"));
  await addTask(page, "Water plants");
  await page.route("**/*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await page.getByRole("button", { name: 'Mark "Water plants" done' }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Orchestra couldn't be reached" })).toBeVisible();
  await expect(page.getByTestId("group-todo")).toContainText("Water plants");
});

test("a link tapped offline stays on the page instead of ending on the browser's error page", async ({ page, context }) => {
  await createList(page, unique("Offline"));
  await addTask(page, "Stay here");
  const url = page.url();
  await context.setOffline(true);
  await page.getByRole("link", { name: "Stay here" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "That opens again when you're back online" })).toBeVisible();
  expect(page.url()).toBe(url);
  await context.setOffline(false);
  await page.getByRole("link", { name: "Stay here" }).click();
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue("Stay here");
});

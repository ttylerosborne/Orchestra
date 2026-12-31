import { expect, test } from "@playwright/test";
import { addTask, createAgent, createList, nyDate, openTask, unique } from "./helpers";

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

test("a page older than the server says to reload, not to check the connection", async ({ page }) => {
  await createList(page, unique("Old page"));
  await addTask(page, "Sweep");
  // What the server answers to an action it no longer has.
  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 404, headers: { "x-nextjs-action-not-found": "1" }, contentType: "text/plain", body: "Server action not found." }) : route.continue(),
  );
  await page.getByRole("button", { name: 'Mark "Sweep" done' }).click();
  const notice = page.getByRole("alert").filter({ hasText: "this page is out of date" });
  await expect(notice.getByRole("button", { name: "Reload" })).toBeVisible();
});

test("a list renamed by an agent shows its new name, and tapping the name doesn't change it back", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Renamer");
  const listId = await createList(page, unique("First"));
  const name = page.getByLabel("List name");
  const mine = unique("Mine");
  await name.fill(mine);
  await name.press("Enter");
  await expect(page.locator(`input[aria-label="List name"][value="${mine}"]`)).toBeVisible();
  const theirs = unique("Theirs");
  expect((await request.patch(`/api/v1/lists/${listId}`, { headers, data: { name: theirs } })).ok()).toBe(true);
  await addTask(page, "Loads the page's data again");
  await expect(name).toHaveValue(theirs);
  await name.focus();
  await name.blur();
  await page.reload();
  await expect(name).toHaveValue(theirs);
});

test("a new agent typed in offline stays in the form", async ({ page, context }) => {
  await page.goto("/settings");
  await context.setOffline(true);
  await page.getByLabel("Agent name").fill("Later");
  await page.getByLabel("Agent handle").fill("later");
  await page.getByRole("button", { name: "Add agent" }).click();
  await expect(page.getByText("You're offline, so that wasn't saved.")).toBeVisible();
  await expect(page.getByLabel("Agent name")).toHaveValue("Later");
  await expect(page.getByLabel("Agent handle")).toHaveValue("later");
});

test("in Settings, a key date and notification choices that can't be saved stay as picked", async ({ page, context }) => {
  const { handle } = await createAgent(page, "Dated");
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  const form = page.getByTestId("notifications").locator("form");
  const mentions = form.getByLabel("An agent mentions me");
  const before = await mentions.isChecked();
  await context.setOffline(true);

  const day = nyDate(5);
  await row.getByLabel("Key works through").fill(day);
  await row.getByRole("button", { name: "Save date" }).click();
  await expect(row.getByRole("status")).toContainText(alert);
  await expect(row.getByLabel("Key works through")).toHaveValue(day);

  await mentions.setChecked(!before);
  await form.getByRole("button", { name: "Save notification settings" }).click();
  await expect(form.getByRole("status")).toContainText(alert);
  await expect(mentions).toBeChecked({ checked: !before });

  await context.setOffline(false);
  await row.getByRole("button", { name: "Save date" }).click();
  await expect(row.getByRole("status")).toHaveText("Saved");
  await expect(row.getByRole("button", { name: "Take date off" })).toBeVisible();
});

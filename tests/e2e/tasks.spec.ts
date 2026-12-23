import { expect, test } from "@playwright/test";
import { addTask, createList, nyDate, openTask, unique } from "./helpers";

test("create a list, add a task, and edit every field", async ({ page }) => {
  const listName = unique("Home");
  await createList(page, listName);
  const title = unique("Fix the porch light");
  await addTask(page, title);
  await openTask(page, title);

  await page.getByLabel("Status").selectOption("doing");
  await expect(page.getByTestId("history")).toContainText("set status to Doing");

  await page.getByLabel("Priority").selectOption("high");
  await expect(page.getByTestId("history")).toContainText("set priority to high");

  const due = nyDate(3);
  await page.getByLabel("Due").fill(due);
  await expect(page.getByTestId("history")).toContainText(`set due date to ${due}`);

  await page.getByLabel("Notes", { exact: true }).fill("Buy a **LED bulb**\n\n- check fuse\n- [x] find ladder");
  await page.getByRole("button", { name: "Save notes" }).click();
  const notes = page.getByTestId("notes-view");
  await expect(notes.locator("strong")).toHaveText("LED bulb");
  await expect(notes.locator("li")).toHaveCount(2);
  await expect(page.getByTestId("history")).toContainText("edited notes");

  const renamed = `${title} (renamed)`;
  await page.getByLabel("Task title", { exact: true }).fill(renamed);
  await page.getByLabel("Task title", { exact: true }).press("Enter");
  await expect(page.getByTestId("history")).toContainText(`renamed to "${renamed}"`);

  // Every change is attributed to Tyler.
  await expect(page.getByTestId("history-item").first()).toContainText("Tyler");

  // Back on the list it shows under Doing with its chips.
  await page.getByRole("navigation").getByRole("link", { name: listName }).first().click();
  const row = page.getByTestId("group-doing").getByTestId("task-row").filter({ hasText: renamed });
  await expect(row).toContainText("high");
});

test("subtasks, comments and completing a task", async ({ page }) => {
  await createList(page, unique("Errands"));
  const title = unique("Plan the trip");
  await addTask(page, title);
  await openTask(page, title);

  await page.getByLabel("New subtask title").fill("Book hotel");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("New subtask title").fill("Rent car");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const subtasks = page.getByTestId("subtasks");
  await expect(subtasks.getByTestId("task-row")).toHaveCount(2);

  await subtasks.getByRole("button", { name: 'Mark "Book hotel" done' }).click();
  await expect(subtasks.getByRole("button", { name: 'Mark "Book hotel" not done' })).toBeVisible();
  await expect(subtasks).toContainText("1 of 2");

  await page.getByLabel("New comment").fill("Hotel booked, **confirmation** in email");
  await page.getByRole("button", { name: "Comment" }).click();
  const comment = page.getByTestId("comment").last();
  await expect(comment).toContainText("Tyler");
  await expect(comment.locator("strong")).toHaveText("confirmation");

  // A subtask opens on its own page and links back to the parent.
  await subtasks.getByRole("link", { name: "Rent car" }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(title);

  await page.getByLabel("Status").selectOption("done");
  await expect(page.getByTestId("history")).toContainText("set status to Done");
});

test("completing from the list moves the task to Done, and delete removes it", async ({ page }) => {
  await createList(page, unique("Work"));
  const title = unique("Send invoice");
  await addTask(page, title);
  await page.getByRole("button", { name: `Mark "${title}" done` }).click();
  const done = page.getByTestId("group-done");
  await expect(done).toContainText("Done 1");
  await done.locator("summary").click();
  await expect(done.getByRole("link", { name: title })).toBeVisible();

  await done.getByRole("link", { name: title }).click();
  await page.getByRole("button", { name: "Delete task" }).click();
  await expect(page.getByText("No tasks yet.")).toBeVisible();
});

test("Today shows overdue, due today and doing", async ({ page }) => {
  await createList(page, unique("Today test"));
  const overdue = unique("Renew registration");
  const dueToday = unique("Call the vet");
  await addTask(page, overdue);
  await addTask(page, dueToday);

  await openTask(page, overdue);
  await page.getByLabel("Due").fill(nyDate(-2));
  await expect(page.getByTestId("history")).toContainText("set due date");
  await page.goBack();

  await openTask(page, dueToday);
  await page.getByLabel("Due").fill(nyDate(0));
  await expect(page.getByTestId("history")).toContainText("set due date");

  await page.goto("/");
  await expect(page.getByTestId("section-overdue")).toContainText(overdue);
  await expect(page.getByTestId("section-due-today")).toContainText(dueToday);
});

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgent, createList, nyDate, unique } from "./helpers";

type Seed = { title: string; status?: string; priority?: string; due_date?: string };

/** The Sunday ending the current week in New York, worked out separately from the app's own code. */
function sundayThisWeek() {
  for (let i = 0; i < 7; i++) {
    const d = nyDate(i);
    if (new Date(`${d}T12:00:00Z`).getUTCDay() === 0) return d;
  }
  throw new Error("no Sunday in the next 7 days");
}

const TASKS: Seed[] = [
  { title: "Late and urgent", priority: "urgent", due_date: nyDate(-2) },
  { title: "Due now", priority: "high", status: "doing", due_date: nyDate(0) },
  { title: "Due Sunday", priority: "high", due_date: sundayThisWeek() },
  { title: "Due next month", priority: "low", status: "waiting", due_date: nyDate(30) },
  { title: "Someday", priority: "normal" },
  { title: "Unsorted" },
  { title: "Finished late", status: "done", priority: "urgent", due_date: nyDate(-3) },
];

async function seed(page: Page, request: APIRequestContext) {
  const { headers, handle } = await createAgent(page, "Test Bot");
  const listId = await createList(page, unique("Filters"));
  for (const t of TASKS) {
    const res = await request.post("/api/v1/tasks", { headers, data: { ...t, list_id: listId } });
    expect(res.status()).toBe(201);
  }
  await page.goto(`/lists/${listId}`);
  return { headers, handle, listId };
}

/** Titles of the open tasks on screen, in any order. */
const openTitles = async (page: Page) =>
  (await page.locator('[data-testid^="group-"]:not([data-testid="group-done"])').getByRole("link").allTextContents()).sort();

test("a list groups tasks by status with counts, and Done starts collapsed", async ({ page, request }) => {
  await seed(page, request);
  await expect(page.getByTestId("group-doing").getByRole("heading")).toHaveText("Doing 1");
  await expect(page.getByTestId("group-todo").getByRole("heading")).toHaveText("To do 4");
  await expect(page.getByTestId("group-waiting").getByRole("heading")).toHaveText("Waiting 1");
  const done = page.getByTestId("group-done");
  await expect(done.locator("summary")).toHaveText("Done 1");
  await expect(done.getByRole("link", { name: "Finished late" })).toBeHidden();
  await done.locator("summary").click();
  await expect(done.getByRole("link", { name: "Finished late" })).toBeVisible();
});

test("a long Done group shows the last finished, and the rest when asked", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Finisher");
  const listId = await createList(page, unique("Long history"));
  const add = async (title: string, data = {}) =>
    expect((await request.post("/api/v1/tasks", { headers, data: { list_id: listId, title, status: "done", ...data } })).status()).toBe(201);
  for (let i = 1; i <= 32; i++) await add(`Finished ${i}`, { priority: "high" });
  await add("Another priority");

  await page.goto(`/lists/${listId}?priority=high`);
  const done = page.getByTestId("group-done");
  await expect(done.locator("summary")).toHaveText("Done 32");
  await done.locator("summary").click();
  await expect(done.getByTestId("task-row")).toHaveCount(30);
  await expect(done.getByTestId("task-row").first()).toContainText("Finished 32");
  await expect(done.getByRole("link", { name: "Finished 2", exact: true })).toHaveCount(0);

  await done.getByRole("link", { name: "Show all 32" }).click();
  await expect(done.getByTestId("task-row")).toHaveCount(32); // still only the filtered ones
  await expect(done.getByRole("link", { name: "Finished 2", exact: true })).toBeVisible();
  await expect(done.getByRole("link", { name: /^Show/ })).toHaveCount(0);
  await page.reload();
  await expect(done.getByRole("link", { name: "Finished 1", exact: true })).toBeVisible();
});

test("each filter shows the right tasks, and the URL brings the view back", async ({ page, request }) => {
  const { listId } = await seed(page, request);
  const priority = page.getByRole("group", { name: "Filter by priority" });
  const due = page.getByRole("group", { name: "Filter by due date" });
  // On a Sunday, "Due Sunday" is also due today.
  const sundayIsToday = sundayThisWeek() === nyDate(0);

  const cases = [
    { group: priority, name: "Urgent", url: "priority=urgent", open: ["Late and urgent"] },
    { group: priority, name: "High", url: "priority=high", open: ["Due Sunday", "Due now"] },
    { group: priority, name: "Normal", url: "priority=normal", open: ["Someday"] },
    { group: priority, name: "Low", url: "priority=low", open: ["Due next month"] },
    { group: priority, name: "None", url: "priority=none", open: ["Unsorted"] },
    { group: due, name: "Overdue", url: "due=overdue", open: ["Late and urgent"] },
    { group: due, name: "Today", url: "due=today", open: sundayIsToday ? ["Due Sunday", "Due now"] : ["Due now"] },
    { group: due, name: "This week", url: "due=week", open: ["Due Sunday", "Due now"] },
    { group: due, name: "No date", url: "due=none", open: ["Someday", "Unsorted"] },
  ];
  for (const c of cases) {
    await test.step(c.url, async () => {
      await page.goto(`/lists/${listId}`);
      await c.group.getByRole("link", { name: c.name, exact: true }).click();
      await expect(page).toHaveURL(`/lists/${listId}?${c.url}`);
      await expect.poll(() => openTitles(page)).toEqual(c.open);
    });
  }

  // Filters combine, survive a reload, and clear one at a time.
  await page.goto(`/lists/${listId}`);
  await priority.getByRole("link", { name: "High", exact: true }).click();
  await expect(page).toHaveURL(/\?priority=high$/);
  await due.getByRole("link", { name: "This week" }).click();
  await expect(page).toHaveURL(/\?priority=high&due=week$/);
  await page.reload();
  await expect(priority.getByRole("link", { name: "High", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(due.getByRole("link", { name: "This week" })).toHaveAttribute("aria-current", "true");
  expect(await openTitles(page)).toEqual(["Due Sunday", "Due now"]);
  await due.getByRole("link", { name: "Overdue" }).click();
  await expect(page.getByText("No tasks match these filters.")).toBeVisible();
  await due.getByRole("link", { name: "Any" }).click();
  await expect(page).toHaveURL(/\?priority=high$/);
});

test("quick add puts a new task in the view you are looking at", async ({ page, request }) => {
  const { listId } = await seed(page, request);
  await page.goto(`/lists/${listId}?priority=high&due=today`);
  await page.getByPlaceholder("Add a high priority task due today").fill("Added while filtered");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const row = page.getByTestId("group-todo").getByTestId("task-row").filter({ hasText: "Added while filtered" });
  await expect(row).toContainText("high");
  await expect(row).toContainText("Today");
});

test("GET /api/v1/tasks takes the same filters", async ({ page, request }) => {
  const { headers, handle, listId } = await seed(page, request);
  const get = (query: string) => request.get(`/api/v1/tasks?list_id=${listId}&${query}`, { headers });
  const titles = async (query: string) => (await (await get(query)).json()).tasks.map((t: Seed) => t.title).sort();

  expect(await titles("priority=urgent")).toEqual(["Finished late", "Late and urgent"]);
  expect(await titles("priority=low,none")).toEqual(["Due next month", "Unsorted"]);
  expect(await titles("due=overdue")).toEqual(["Late and urgent"]);
  expect(await titles("due=week")).toEqual(["Due Sunday", "Due now"]);
  expect(await titles("due=none&status=todo")).toEqual(["Someday", "Unsorted"]);

  for (const query of ["priority=someday", "due=later"]) {
    const bad = await get(query);
    expect(bad.status()).toBe(400);
    expect((await bad.json()).error.code).toBe("invalid_request");
  }

  expect((await request.get("/api/v1/tasks?due=today")).status()).toBe(401);
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  expect((await get("due=today")).status()).toBe(401);
});

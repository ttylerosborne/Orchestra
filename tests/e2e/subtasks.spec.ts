import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgentKey, createList, nyDate, unique } from "./helpers";

async function setup(page: Page, request: APIRequestContext) {
  const { headers, handle } = await createAgentKey(page);
  const listId = await createList(page, unique("Projects"));
  const add = async (title: string, parentId?: string, list = listId) =>
    (await (await request.post("/api/v1/tasks", { headers, data: { title, list_id: list, parent_id: parentId } })).json()).task;
  const patch = (id: string, data: object) => request.patch(`/api/v1/tasks/${id}`, { headers, data });
  const get = async (id: string) => (await (await request.get(`/api/v1/tasks/${id}`, { headers })).json()).task;
  return { headers, handle, listId, add, patch, get };
}

const section = (page: Page) => page.getByTestId("subtasks");
const titles = (page: Page) => section(page).getByTestId("task-row").getByRole("link").allTextContents();

test("add, tick and reorder subtasks, and the parent shows its progress", async ({ page, request }) => {
  const { listId, add } = await setup(page, request);
  const parent = await add("Paint the fence");
  await page.goto(`/tasks/${parent.id}`);
  for (const title of ["Sand", "Prime", "Paint"]) {
    await page.getByLabel("New subtask title").fill(title);
    await page.getByLabel("New subtask title").press("Enter");
    await expect(section(page).getByRole("link", { name: title })).toBeVisible();
  }
  await section(page).getByRole("button", { name: 'Mark "Sand" done' }).click();
  await expect(section(page).getByRole("heading")).toHaveText("Subtasks 1 of 3");
  expect(await titles(page)).toEqual(["Sand", "Prime", "Paint"]); // ticking doesn't move it

  await page.getByRole("button", { name: 'Reorder "Paint"' }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("status")).toContainText("Paint is over position 3 of 3.");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("status")).toContainText("Paint is over position 2 of 3.");
  const save = page.waitForResponse((r) => r.request().method() === "POST" && r.ok());
  await page.keyboard.press("Space");
  await expect.poll(() => titles(page)).toEqual(["Sand", "Paint", "Prime"]);
  await save;
  await page.reload();
  expect(await titles(page)).toEqual(["Sand", "Paint", "Prime"]);

  await page.goto(`/lists/${listId}`);
  await expect(page.getByTestId("task-row").filter({ hasText: "Paint the fence" })).toContainText("1 of 3 subtasks");
});

test("turn a subtask into a normal task and back", async ({ page, request }) => {
  const { listId, add } = await setup(page, request);
  const parent = await add("Garden");
  const child = await add("Plant tulips", parent.id);

  await page.goto(`/tasks/${child.id}`);
  await page.getByText("Task options").click();
  await page.getByRole("button", { name: "Make this a normal task" }).click();
  await expect(page.getByTestId("history")).toContainText("Tyler made this a normal task");
  await page.goto(`/lists/${listId}`);
  await expect(page.getByTestId("task-row")).toHaveCount(2);

  await page.goto(`/tasks/${child.id}`);
  await page.getByText("Task options").click();
  await page.getByLabel("Parent task").selectOption({ label: "Garden" });
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByTestId("history")).toContainText("Tyler made this a subtask");
  await page.goto(`/tasks/${parent.id}`);
  expect(await titles(page)).toEqual(["Plant tulips"]);
});

test("a task with subtasks can't become a subtask, and the page says why", async ({ page, request }) => {
  const { add } = await setup(page, request);
  const parent = await add("Kitchen");
  await add("Order tiles", parent.id);
  await add("House");
  await page.goto(`/tasks/${parent.id}`);
  await page.getByText("Task options").click();
  await page.getByLabel("Parent task").selectOption({ label: "House" });
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByTestId("task-options").getByRole("alert")).toHaveText(
    '"Kitchen" has subtasks of its own, and subtasks only go one level deep. Make those normal tasks first.',
  );
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue("Kitchen");
});

test("status, priority and due date are chips", async ({ page, request }) => {
  const { add, get } = await setup(page, request);
  const task = await add("Chips");
  await page.goto(`/tasks/${task.id}`);
  await expect(page.getByText("No due date")).toBeVisible();
  await page.getByLabel("Due").fill(nyDate(1));
  await expect(page.getByText("Due Tomorrow")).toBeVisible();
  await page.getByRole("button", { name: "Remove date" }).click();
  await expect(page.getByText("No due date")).toBeVisible();
  expect((await get(task.id)).due_date).toBeNull();

  // Big enough to tap.
  for (const name of ["Status", "Priority", "Due"]) {
    expect((await page.getByLabel(name).boundingBox())!.height).toBeGreaterThanOrEqual(40);
  }
});

test("the API promotes and demotes with parent_id, and keeps subtasks one level deep", async ({ page, request }) => {
  const { headers, handle, listId, add, patch, get } = await setup(page, request);
  const other = (await (await request.post("/api/v1/lists", { headers, data: { name: unique("Other") } })).json()).list;
  const a = await add("A");
  const b = await add("B", a.id);
  const c = await add("C", undefined, other.id);

  // Demoting into another list's task moves it there.
  expect((await patch(c.id, { parent_id: a.id })).status()).toBe(200);
  expect(await get(c.id)).toMatchObject({ parent_id: a.id, list_id: listId });
  // Promoting can move it in the same step.
  expect((await patch(c.id, { parent_id: null, list_id: other.id })).status()).toBe(200);
  expect(await get(c.id)).toMatchObject({ parent_id: null, list_id: other.id });

  const activity = (await (await request.get(`/api/v1/tasks/${c.id}/activity`, { headers })).json()).activity;
  expect(activity[0]).toMatchObject({ actor: { handle }, via: "api", changes: { parent_id: { from: a.id, to: null } } });

  const refused: [string, object, RegExp][] = [
    [c.id, { parent_id: b.id }, /one level deep/], // b is a subtask
    [a.id, { parent_id: c.id }, /one level deep/], // a has a subtask
    [a.id, { parent_id: a.id }, /its own subtask/],
    [b.id, { list_id: other.id }, /move the parent/],
    [c.id, { parent_id: a.id, list_id: other.id }, /parent's list/],
  ];
  for (const [id, data, message] of refused) {
    const res = await patch(id, data);
    expect(res.status()).toBe(400);
    expect((await res.json()).error.message).toMatch(message);
  }
  expect((await patch(c.id, { parent_id: "00000000-0000-0000-0000-000000000000" })).status()).toBe(404);
  expect((await request.patch(`/api/v1/tasks/${c.id}`, { data: { parent_id: null } })).status()).toBe(401);

  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  expect((await patch(c.id, { parent_id: a.id })).status()).toBe(401);
});

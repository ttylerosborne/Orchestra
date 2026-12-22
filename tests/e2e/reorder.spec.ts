import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgentKey, createList, unique } from "./helpers";

type Task = { id: string; title: string; list_id: string; position: number };

const titles = (page: Page) => page.getByTestId("group-todo").getByTestId("task-row").getByRole("link").allTextContents();
const handle = (page: Page, title: string) => page.getByRole("button", { name: `Reorder "${title}"` });

/** Reordering saves in the background, so wait for the save before reloading. */
const saved = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && r.ok());

async function setup(page: Page, request: APIRequestContext, names: string[]) {
  const { headers, handle: agent } = await createAgentKey(page);
  const listId = await createList(page, unique("Reorder"));
  const tasks: Task[] = [];
  for (const title of names) {
    const res = await request.post("/api/v1/tasks", { headers, data: { title, list_id: listId } });
    tasks.push((await res.json()).task);
  }
  const order = async (id = listId) =>
    (await (await request.get(`/api/v1/tasks?list_id=${id}&top_level=true&sort=manual`, { headers })).json()).tasks.map((t: Task) => t.title);
  const history = async (id: string) => (await (await request.get(`/api/v1/tasks/${id}/activity`, { headers })).json()).activity;
  await page.goto(`/lists/${listId}`);
  return { headers, agent, listId, tasks, order, history };
}

test("drag a task by its handle, and the order is still there after a reload", async ({ page, request }) => {
  const { tasks, history } = await setup(page, request, ["One", "Two", "Three"]);
  expect(await titles(page)).toEqual(["One", "Two", "Three"]);

  const from = (await handle(page, "Three").boundingBox())!;
  const to = (await handle(page, "One").boundingBox())!;
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from.y, { steps: 3 });
  await page.mouse.move(x, to.y + 4, { steps: 8 });
  const save = saved(page);
  await page.mouse.up();
  await expect.poll(() => titles(page)).toEqual(["Three", "One", "Two"]);
  await save;
  await page.reload();
  expect(await titles(page)).toEqual(["Three", "One", "Two"]);

  // Reordering is not a history event.
  for (const t of tasks) expect((await history(t.id)).map((a: { action: string }) => a.action)).toEqual(["created"]);
});

test("reorder with the keyboard", async ({ page, request }) => {
  await setup(page, request, ["One", "Two", "Three"]);
  await handle(page, "One").focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("status")).toContainText("One is over position 1 of 3.");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("status")).toContainText("One is over position 2 of 3.");
  const save = saved(page);
  await page.keyboard.press("Space");
  await expect.poll(() => titles(page)).toEqual(["Two", "One", "Three"]);
  await save;
  await page.reload();
  expect(await titles(page)).toEqual(["Two", "One", "Three"]);
});

test("moving a task to another list takes its subtasks along and is in the history", async ({ page, request }) => {
  const { headers, tasks, listId, history } = await setup(page, request, ["Parent"]);
  const sub = (await (await request.post("/api/v1/tasks", { headers, data: { title: "Child", parent_id: tasks[0].id } })).json()).task;
  const targetName = unique("Target");
  const targetId = await createList(page, targetName);

  await page.goto(`/tasks/${tasks[0].id}`);
  await page.getByLabel("List", { exact: true }).selectOption({ label: targetName });
  await expect(page.getByTestId("history")).toContainText("Tyler moved to another list");

  await page.goto(`/lists/${listId}`);
  await expect(page.getByText("No tasks yet.")).toBeVisible();
  await page.goto(`/lists/${targetId}`);
  await expect(page.getByTestId("task-row").filter({ hasText: "Parent" })).toContainText("0/1 subtasks");
  expect((await (await request.get(`/api/v1/tasks/${sub.id}`, { headers })).json()).task.list_id).toBe(targetId);
  expect((await history(tasks[0].id))[0]).toMatchObject({ via: "web", changes: { list_id: { from: listId, to: targetId } } });
});

test("the API reorders with after_id or position, and moves with list_id", async ({ page, request }) => {
  const { headers, agent, listId, tasks, order, history } = await setup(page, request, ["A", "B", "C", "D"]);
  const [a, b, c, d] = tasks;
  const patch = (id: string, data: object) => request.patch(`/api/v1/tasks/${id}`, { headers, data });

  expect((await patch(d.id, { after_id: a.id })).status()).toBe(200);
  expect(await order()).toEqual(["A", "D", "B", "C"]);
  await patch(c.id, { after_id: null });
  expect(await order()).toEqual(["C", "A", "D", "B"]);
  await patch(c.id, { position: 1000 });
  expect(await order()).toEqual(["A", "D", "B", "C"]);

  // Always dropping into the same gap would run out of room between positions. The siblings get spread out instead.
  for (let i = 0; i < 40; i++) {
    await patch(d.id, { after_id: a.id });
    await patch(b.id, { after_id: a.id });
  }
  expect(await order()).toEqual(["A", "B", "D", "C"]);
  expect((await history(d.id)).length).toBe(1);

  // A moved task goes to the end of the new list, under the agent's name.
  const other = (await (await request.post("/api/v1/lists", { headers, data: { name: unique("Other") } })).json()).list;
  await request.post("/api/v1/tasks", { headers, data: { title: "Already here", list_id: other.id } });
  expect((await patch(a.id, { list_id: other.id })).status()).toBe(200);
  expect(await order(other.id)).toEqual(["Already here", "A"]);
  expect((await history(a.id))[0]).toMatchObject({ actor: { handle: agent }, via: "api", changes: { list_id: { from: listId, to: other.id } } });

  // Bad targets and signatures.
  expect((await patch(b.id, { after_id: a.id })).status()).toBe(400); // in another list now
  expect((await patch(b.id, { after_id: b.id })).status()).toBe(400);
  expect((await patch(b.id, { after_id: null, position: 1 })).status()).toBe(400);
  expect((await request.patch(`/api/v1/tasks/${b.id}`, { data: { after_id: null } })).status()).toBe(401);
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${agent}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  expect((await patch(b.id, { after_id: null })).status()).toBe(401);
});

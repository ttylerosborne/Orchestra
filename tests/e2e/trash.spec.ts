import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createAgent, createList, unique } from "./helpers";

async function withDb<T>(run: (sql: postgres.Sql) => Promise<T>) {
  const sql = postgres(TEST_DB, { max: 1 });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

async function setup(page: Page, request: APIRequestContext) {
  const agent = await createAgent(page, "Test Bot");
  const { headers } = agent;
  const listId = await createList(page, unique("Trash test"));
  const add = async (title: string, parentId?: string) =>
    (await (await request.post("/api/v1/tasks", { headers, data: { title, list_id: listId, parent_id: parentId } })).json()).task;
  const remove = async (id: string) => expect((await request.delete(`/api/v1/tasks/${id}`, { headers })).status()).toBeLessThan(300);
  const restore = (id: string) => request.post(`/api/v1/tasks/${id}/restore`, { headers });
  const trash = async () => (await (await request.get(`/api/v1/tasks?deleted=true&list_id=${listId}`, { headers })).json()).tasks;
  const live = async () =>
    (await (await request.get(`/api/v1/tasks?list_id=${listId}`, { headers })).json()).tasks.map((t: { title: string }) => t.title).sort();
  return { ...agent, listId, add, remove, restore, trash, live };
}

test("an agent deletes a task over the API, Tyler restores it on the web, and history shows both", async ({ page, request, isMobile }) => {
  const { add, remove } = await setup(page, request);
  const title = unique("Water the plants");
  const task = await add(title);
  await add("Fill the can", task.id);
  await remove(task.id);
  expect((await page.goto(`/tasks/${task.id}`))!.status()).toBe(404);

  // Phones reach the trash from the Lists screen, the Mac from the sidebar.
  await page.goto("/lists");
  await page.getByRole(isMobile ? "main" : "navigation").getByRole("link", { name: "Trash", exact: true }).click();
  const row = page.getByTestId("trash-row").filter({ hasText: title });
  await expect(row).toContainText("Deleted by Test Bot");
  await expect(row).toContainText("with 1 subtask");
  await row.getByRole("button", { name: `Restore "${title}"` }).click();
  await expect(row).toHaveCount(0);

  await page.goto(`/tasks/${task.id}`);
  await expect(page.getByTestId("subtasks").getByRole("link", { name: "Fill the can" })).toBeVisible();
  await expect(page.getByTestId("history")).toContainText("Test Bot deleted this via API");
  await expect(page.getByTestId("history")).toContainText("Tyler restored this");
});

test("restore brings back only what was deleted together", async ({ page, request }) => {
  const { add, remove, restore, trash, live } = await setup(page, request);
  const parent = await add("Parent");
  const first = await add("Deleted first", parent.id);
  await add("Deleted with parent", parent.id);
  await remove(first.id);
  await remove(parent.id);
  expect((await trash()).map((t: { title: string }) => t.title)).toEqual(["Parent", "Deleted first"]);

  const early = await restore(first.id);
  expect(early.status()).toBe(400);
  expect((await early.json()).error.message).toContain('Restore "Parent" first');
  await page.goto("/trash");
  const row = page.getByTestId("trash-row").filter({ hasText: "Deleted first" }).first();
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(row.getByRole("alert")).toContainText('Restore "Parent" first');

  expect((await restore(parent.id)).status()).toBe(200);
  expect(await live()).toEqual(["Deleted with parent", "Parent"]);
  expect((await restore(first.id)).status()).toBe(200);
  expect(await live()).toEqual(["Deleted first", "Deleted with parent", "Parent"]);
});

test("a restored subtask becomes a normal task if its parent is now a subtask", async ({ page, request }) => {
  const { headers, add, remove, restore } = await setup(page, request);
  const [top, parent] = [await add("Top"), await add("Middle")];
  const child = await add("Child", parent.id);
  await remove(child.id);
  expect((await request.patch(`/api/v1/tasks/${parent.id}`, { headers, data: { parent_id: top.id } })).status()).toBe(200);
  expect((await (await restore(child.id)).json()).task.parent_id).toBeNull();
});

test("the API lists and restores deleted tasks, with the right names and keys", async ({ page, request }) => {
  const { headers, handle, add, remove, restore, trash } = await setup(page, request);
  const task = await add("Gone");
  await remove(task.id);
  expect(await trash()).toMatchObject([{ id: task.id, deleted_by: { handle }, deleted_subtask_count: 0, list_archived: false }]);
  expect((await request.get(`/api/v1/tasks/${task.id}`, { headers })).status()).toBe(404);
  expect((await restore(String(task.number))).status()).toBe(200);
  expect((await restore(task.id)).status()).toBe(200); // already back, nothing to do
  expect(await trash()).toEqual([]);
  const { activity } = await (await request.get(`/api/v1/tasks/${task.id}/activity`, { headers })).json();
  expect(activity.map((a: { action: string }) => a.action)).toEqual(["updated", "deleted", "created"]);
  expect(activity[0]).toMatchObject({ actor: { handle }, via: "api", changes: { deleted_at: { to: null } } });

  expect((await restore("999999")).status()).toBe(404);
  expect((await request.post(`/api/v1/tasks/${task.id}/restore`)).status()).toBe(401);
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  expect((await restore(task.id)).status()).toBe(401);
});

test("nothing hard deletes a task, comment or list", async ({ page, request }) => {
  const { headers, listId, add, remove } = await setup(page, request);
  const task = await add("Keep me");
  const sub = await add("Keep me too", task.id);
  await request.post(`/api/v1/tasks/${task.id}/comments`, { headers, data: { body_md: "Keep this as well" } });
  const [comment] = (await (await request.get(`/api/v1/tasks/${task.id}/comments`, { headers })).json()).comments;

  // Every address that names one of them: only the task takes DELETE, and that is a soft delete.
  for (const path of [`lists/${listId}`, "lists", "tasks", `tasks/${task.id}/comments`, `tasks/${task.id}/activity`]) {
    expect((await request.delete(`/api/v1/${path}`, { headers })).status(), path).toBe(405);
  }
  await remove(task.id);
  await withDb(async (sql) => {
    expect(await sql`select id from tasks where id in ${sql([task.id, sub.id])}`).toHaveLength(2);
    expect(await sql`select id from comments where id = ${comment.id}`).toHaveLength(1);
    // The database itself refuses to take tasks and comments down with a list or a task.
    await expect(sql`delete from lists where id = ${listId}`).rejects.toThrow(/foreign key/);
    await expect(sql`delete from tasks where id = ${task.id}`).rejects.toThrow(/foreign key/);
  });
});

import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { addTask, createAgent, createList, nyDate, pickUpWithKeyboard, unique } from "./helpers";

// Lists have no history on screen or in the API yet, so read it from the database.
async function listHistory(listId: string) {
  const sql = postgres(TEST_DB, { max: 1 });
  try {
    return await sql`
      select g.action, g.changes, g.via, a.kind as actor_kind, a.handle
      from activity_log g join actors a on a.id = g.actor_id
      where g.entity_type = 'list' and g.entity_id = ${listId}
      order by g.id`;
  } finally {
    await sql.end();
  }
}

test("rename and archive a list, and history records both", async ({ page }) => {
  const name = unique("Errands");
  const id = await createList(page, name);
  const main = page.getByRole("main");

  const renamed = `${name} (renamed)`;
  await page.getByLabel("List name").fill(renamed);
  await page.getByLabel("List name").press("Enter");
  await expect.poll(async () => (await listHistory(id)).length).toBe(2);
  await page.goto("/lists");
  await expect(main.getByRole("link", { name: renamed })).toBeVisible();

  await page.goto(`/lists/${id}`);
  await expect(page.getByLabel("List name")).toHaveValue(renamed);
  await page.getByText("List options").click();
  await page.getByRole("button", { name: "Archive this list" }).click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(main.getByRole("link", { name: renamed })).toHaveCount(0);

  expect(await listHistory(id)).toMatchObject([
    { action: "created", changes: {}, via: "web", actor_kind: "human" },
    { action: "updated", changes: { name: { from: name, to: renamed } }, via: "web", actor_kind: "human" },
    { action: "updated", changes: { archived: { from: false, to: true } }, via: "web", actor_kind: "human" },
  ]);
});

test("pick a color, and it shows wherever the list does", async ({ page }) => {
  const name = unique("Colorful");
  const id = await createList(page, name);
  await page.getByText("List options").click();
  const colors = page.getByRole("group", { name: "List color" });
  await expect(colors.getByRole("button", { name: "No color" })).toHaveAttribute("aria-pressed", "true");
  await colors.getByRole("button", { name: "Green" }).click();
  await expect(colors.getByRole("button", { name: "Green" })).toHaveAttribute("aria-pressed", "true");

  await page.goto("/lists");
  await expect(page.getByTestId("list-row").filter({ hasText: name }).locator("[data-color]")).toHaveAttribute("data-color", "green");
  expect((await listHistory(id))[1].changes).toEqual({ color: { from: null, to: "green" } });
});

test("reorder lists with the keyboard, and the order holds after a reload", async ({ page }) => {
  const [first, second] = [unique("First"), unique("Second")];
  await createList(page, first);
  const secondId = await createList(page, second);
  await page.goto("/lists");
  const lastTwo = async () => (await page.getByTestId("list-row").locator("a span.truncate").allTextContents()).slice(-2);
  expect(await lastTwo()).toEqual([first, second]);

  await pickUpWithKeyboard(page, second);
  const before = await page.getByRole("status").textContent();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("status")).not.toHaveText(before!);
  const save = page.waitForResponse((r) => r.request().method() === "POST" && r.ok());
  await page.keyboard.press("Space");
  await expect.poll(lastTwo).toEqual([second, first]);
  await save;
  await page.reload();
  expect(await lastTwo()).toEqual([second, first]);
  expect((await listHistory(secondId)).map((h) => h.action)).toEqual(["created", "reordered"]);
});

test("archiving hides a list and its tasks from Today and search, and restore brings them back", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Test Bot");
  const name = unique("Seasonal");
  const title = unique("Rake");
  const id = await createList(page, name);
  await addTask(page, title);
  const search = async () => (await (await request.get(`/api/v1/tasks?q=${encodeURIComponent(title)}`, { headers })).json()).tasks;
  const [task] = await search();
  await request.patch(`/api/v1/tasks/${task.id}`, { headers, data: { due_date: nyDate(0) } });
  const main = page.getByRole("main");
  await page.goto("/");
  await expect(main.getByRole("link", { name: title })).toBeVisible();

  await page.goto(`/lists/${id}`);
  await page.getByText("List options").click();
  await page.getByRole("button", { name: "Archive this list" }).click();
  await expect(page).toHaveURL(/\/lists$/);
  expect(await search()).toEqual([]);
  await page.goto("/");
  await expect(main.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: title })).toHaveCount(0);

  // An old link to the list still explains itself.
  await page.goto(`/lists/${id}`);
  await expect(page.getByText("This list is archived.")).toBeVisible();

  await page.goto("/lists");
  await page.getByTestId("archived-lists").locator("summary").click();
  await page.getByRole("button", { name: `Restore "${name}"` }).click();
  await expect(main.getByRole("link", { name })).toBeVisible();
  expect(await search()).toHaveLength(1);
  await page.goto(`/lists/${id}`);
  await expect(main.getByRole("link", { name: title })).toBeVisible();
});

test("the API manages lists: create, edit, reorder, archive and restore", async ({ page, request }) => {
  const { headers, handle } = await createAgent(page, "Test Bot");
  const create = async (name: string, color?: string) =>
    (await (await request.post("/api/v1/lists", { headers, data: { name, color } })).json()).list;
  const patch = (id: string, data: object) => request.patch(`/api/v1/lists/${id}`, { headers, data });
  const ids = async (query = "") => (await (await request.get(`/api/v1/lists${query}`, { headers })).json()).lists.map((l: { id: string }) => l.id);

  const a = await create(unique("Api A"), "teal");
  const b = await create(unique("Api B"));
  expect(a).toMatchObject({ color: "teal", archived: false, open_count: 0 });
  expect(b.color).toBeNull();

  const renamed = `${b.name} v2`;
  const edited = await patch(b.id, { name: renamed, color: "pink" });
  expect(edited.status()).toBe(200);
  expect((await edited.json()).list).toMatchObject({ name: renamed, color: "pink" });

  await patch(b.id, { after_id: null });
  expect((await ids())[0]).toBe(b.id);
  await patch(b.id, { after_id: a.id });
  expect((await ids()).slice(-2)).toEqual([a.id, b.id]);

  expect((await (await patch(b.id, { archived: true })).json()).list.archived).toBe(true);
  expect(await ids()).not.toContain(b.id);
  expect(await ids("?archived=true")).toContain(b.id);
  expect(await ids("?archived=all")).toEqual(expect.arrayContaining([a.id, b.id]));
  expect((await request.get(`/api/v1/lists/${b.id}`, { headers })).status()).toBe(200);
  // An archived list takes no new tasks or docs, and can't be a place to move to.
  expect((await request.post("/api/v1/tasks", { headers, data: { title: "Nope", list_id: b.id } })).status()).toBe(404);
  expect((await request.post("/api/v1/docs", { headers, data: { title: "Nope", list_id: b.id } })).status()).toBe(404);
  expect((await patch(a.id, { after_id: b.id })).status()).toBe(400);
  await patch(b.id, { archived: false });
  expect(await ids()).toContain(b.id);

  const history = await listHistory(b.id);
  expect(history.map((h) => Object.keys(h.changes).sort())).toEqual([[], ["color", "name"], ["position"], ["position"], ["archived"], ["archived"]]);
  expect(history.every((h) => h.handle === handle && h.via === "api")).toBe(true);

  for (const data of [{}, { color: "plaid" }, { name: "" }, { after_id: null, position: 1 }]) expect((await patch(a.id, data)).status()).toBe(400);
  expect((await patch("00000000-0000-0000-0000-000000000000", { name: "x" })).status()).toBe(404);
  expect((await request.get("/api/v1/lists/not-an-id", { headers })).status()).toBe(404);
  expect((await request.get("/api/v1/lists?archived=maybe", { headers })).status()).toBe(400);

  const calls = (h?: Record<string, string>) => [
    request.get("/api/v1/lists", { headers: h }),
    request.get(`/api/v1/lists/${a.id}`, { headers: h }),
    request.patch(`/api/v1/lists/${a.id}`, { headers: h, data: { name: "x" } }),
    request.post("/api/v1/lists", { headers: h, data: { name: "x" } }),
  ];
  for (const res of await Promise.all(calls())) expect(res.status()).toBe(401);
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  for (const res of await Promise.all(calls(headers))) expect(res.status()).toBe(401);
});

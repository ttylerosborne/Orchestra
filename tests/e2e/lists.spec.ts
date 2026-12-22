import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createList, unique } from "./helpers";

// Lists have no history on screen or in the API yet, so read it from the database.
async function listHistory(listId: string) {
  const sql = postgres(TEST_DB, { max: 1 });
  try {
    return await sql`
      select g.action, g.changes, g.via, a.kind as actor_kind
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

  expect(await listHistory(id)).toEqual([
    { action: "created", changes: {}, via: "web", actor_kind: "human" },
    { action: "updated", changes: { name: { from: name, to: renamed } }, via: "web", actor_kind: "human" },
    { action: "updated", changes: { archived: { from: false, to: true } }, via: "web", actor_kind: "human" },
  ]);
});

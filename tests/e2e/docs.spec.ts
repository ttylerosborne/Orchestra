import { expect, test, type Page } from "@playwright/test";
import { createAgent, createList, unique } from "./helpers";

const body = (page: Page) => page.getByLabel("Doc body");
const view = (page: Page) => page.getByTestId("doc-view");
const saved = (page: Page) => expect(page.getByTestId("save-status")).toHaveText("Saved");
const edits = (page: Page) => page.getByTestId("history-item").filter({ hasText: "edited the text" });

async function createDoc(page: Page, title: string) {
  await page.goto("/docs");
  await page.getByLabel("New doc title").fill(title);
  await page.getByRole("button", { name: "Create doc" }).click();
  await expect(page).toHaveURL(/\/docs\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("Doc title", { exact: true })).toHaveValue(title);
  return page.url().split("/docs/")[1];
}

test("write a doc, it saves by itself, and it is still there after a reload", async ({ page, isMobile }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: isMobile ? "Tabs" : "Main" }).getByRole("link", { name: "Docs" }).click();
  await expect(page.getByRole("heading", { name: "Docs" })).toBeVisible();

  const title = unique("Packing list");
  await createDoc(page, title);
  if (isMobile) {
    // Below 16px, iPhone Safari zooms in when you tap the box.
    expect(parseFloat(await body(page).evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  }
  await body(page).fill("# Beach\n\nBring **sunscreen**");
  await saved(page);
  await page.reload();
  await expect(view(page).locator("h1")).toHaveText("Beach");
  await expect(view(page).locator("strong")).toHaveText("sunscreen");

  // Edit again and look at the result.
  await page.getByRole("button", { name: "Edit doc" }).click();
  await body(page).fill("Bring a **towel**");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(view(page).locator("strong")).toHaveText("towel");
  await expect(edits(page)).toHaveCount(2);

  const renamed = `${title} (summer)`;
  await page.getByLabel("Doc title", { exact: true }).fill(renamed);
  await page.getByLabel("Doc title", { exact: true }).press("Enter");
  await expect(page.getByTestId("history")).toContainText(`renamed it to "${renamed}"`);

  // The last changed doc is first in the list, with who changed it.
  await page.goto("/docs");
  await expect(page.getByTestId("doc-row").first()).toContainText(renamed);
  await expect(page.getByTestId("doc-row").first()).toContainText("Tyler");
});

test("leaving right after typing still saves", async ({ page }) => {
  const id = await createDoc(page, unique("Quick note"));
  await body(page).fill("Typed and left");
  await page.getByRole("article").getByRole("link", { name: "Docs" }).click();
  await expect(page.getByRole("heading", { name: "Docs" })).toBeVisible();
  await expect(async () => {
    await page.goto(`/docs/${id}`);
    await expect(view(page)).toContainText("Typed and left", { timeout: 1000 });
  }).toPass();
});

test("several autosaves in one sitting are one history entry", async ({ page }) => {
  await createDoc(page, unique("Long draft"));
  for (const text of ["One", "One two", "One two three"]) {
    await body(page).fill(text);
    await expect(page.getByTestId("save-status")).toHaveText("Saving...");
    await saved(page);
  }
  await page.reload();
  await expect(edits(page)).toHaveCount(1);
  await edits(page).getByRole("link", { name: "See the version before" }).click();
  await expect(page.getByTestId("doc-version")).toContainText("The doc was empty.");
});

test("an agent's edit shows its name, and the earlier version can be restored", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Editor Bot");
  const id = await createDoc(page, unique("House rules"));
  await body(page).fill("Shoes **off** inside");
  await saved(page);

  expect((await request.patch(`/api/v1/docs/${id}`, { headers, data: { body_md: "Anything goes" } })).status()).toBe(200);
  await page.reload();
  await expect(view(page)).toHaveText("Anything goes");
  await expect(page.getByTestId("doc-changed")).toContainText("Editor Bot");
  const botEdit = edits(page).filter({ hasText: "Editor Bot" });
  await expect(botEdit).toContainText("via API");
  await page.goto("/docs");
  await expect(page.getByTestId("doc-row").first()).toContainText("Editor Bot");

  await page.goto(`/docs/${id}`);
  await botEdit.getByRole("link", { name: "See the version before" }).click();
  await expect(page.getByTestId("doc-version").locator("strong")).toHaveText("off");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(view(page)).toHaveText("Shoes off inside");
  await expect(page.getByTestId("doc-changed")).toContainText("Tyler");
  await expect(edits(page)).toHaveCount(3); // the restore is a change too, so it can be undone
});

test("an agent's change during your edit is never overwritten without asking", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Busy Bot");
  const id = await createDoc(page, unique("Shared plan"));
  await body(page).fill("My start");
  await saved(page);
  const botWrites = (text: string) => request.patch(`/api/v1/docs/${id}`, { headers, data: { body_md: text } });
  const stored = async () => (await (await request.get(`/api/v1/docs/${id}`, { headers })).json()).doc.body_md;

  await botWrites("Bot one");
  await body(page).fill("My start, and more");
  const alert = page.getByRole("alert").filter({ hasText: "Busy Bot changed this doc" });
  await expect(alert).toBeVisible();
  expect(await stored()).toBe("Bot one");
  await alert.getByRole("button", { name: "Keep mine" }).click();
  await saved(page);
  expect(await stored()).toBe("My start, and more");

  await botWrites("Bot two");
  await body(page).fill("My third try");
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Use theirs" }).click();
  await expect(body(page)).toHaveValue("Bot two");
  expect(await stored()).toBe("Bot two");
});

test("a doc can sit on a list, and delete takes it away", async ({ page }) => {
  const listName = unique("Trip");
  const listId = await createList(page, listName);
  const title = unique("Itinerary");
  await createDoc(page, title);
  await page.getByLabel("List", { exact: true }).selectOption({ label: listName });
  await expect(page.getByTestId("history")).toContainText("moved it to another list");

  await page.goto(`/lists/${listId}`);
  await page.getByTestId("list-docs").getByRole("link", { name: title }).click();
  await page.getByRole("button", { name: "Delete doc" }).click();
  await expect(page).toHaveURL(/\/docs$/);
  await expect(page.getByTestId("doc-row").filter({ hasText: title })).toHaveCount(0);
  await page.goto(`/lists/${listId}`);
  await expect(page.getByTestId("list-docs")).toHaveCount(0);
});

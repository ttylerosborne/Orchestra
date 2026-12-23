import { expect, test, type Page } from "@playwright/test";
import { createList, unique } from "./helpers";

// The palette is for the Mac keyboard, so this file runs on desktop only (see testMatch in playwright.config.ts).

const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });
const box = (page: Page) => page.getByRole("combobox", { name: "Jump to or run a command" });
const option = (page: Page, name: string | RegExp) => page.getByRole("option", { name, exact: true });
const anyDialog = (page: Page) => page.getByRole("dialog");

async function openPalette(page: Page) {
  // Right after a page load the key can arrive before the page is listening, so press until it opens.
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(box(page)).toBeFocused({ timeout: 1000 });
  }).toPass();
}

async function createDoc(page: Page, title: string) {
  await page.goto("/docs");
  await page.getByLabel("New doc title").fill(title);
  await page.getByRole("button", { name: "Create doc" }).click();
  await expect(page).toHaveURL(/\/docs\/[0-9a-f-]{36}$/);
  return page.url().split("/docs/")[1];
}

test("open with Cmd-K, create a task and jump to a doc, all without the mouse", async ({ page }) => {
  const listName = unique("Keyboard list");
  const listId = await createList(page, listName);
  const docTitle = unique("Quokka handbook");
  await createDoc(page, docTitle);
  const taskTitle = unique("Water the ferns");

  await page.goto("/");
  await openPalette(page);
  await expect(option(page, "New task N")).toHaveAttribute("aria-selected", "true");

  // Create a task: pick the command, type the title, choose the list, press Enter.
  await page.keyboard.type("new ta");
  await expect(page.getByRole("option")).toHaveCount(3); // New task, Search everything for, New task "new ta"
  await page.keyboard.press("Enter");
  const title = page.getByRole("dialog", { name: "New task" }).getByLabel("Task title");
  await expect(title).toBeFocused();
  await page.keyboard.type(taskTitle);
  await page.keyboard.press("Tab");
  const list = page.getByRole("dialog", { name: "New task" }).getByLabel("List");
  await expect(list).toBeFocused();
  await list.selectOption({ label: listName });
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");

  // It stays out of the way: the palette closes, a short note says where the task went, and we are still on Today.
  await expect(anyDialog(page)).toHaveCount(0);
  await expect(page.getByTestId("palette-note")).toHaveText(`Added "${taskTitle}" to ${listName}.`);
  await expect(page).toHaveURL(/\/$/);

  // Jump to the doc by typing its title.
  await openPalette(page);
  await page.keyboard.type(docTitle);
  // The doc is found as we type and goes above "Search everything for", so Enter opens it.
  await expect(option(page, `${docTitle} Doc`)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\/\d+$/); // search opens a doc by its number
  await expect(page.getByLabel("Doc title", { exact: true })).toHaveValue(docTitle);
  await expect(anyDialog(page)).toHaveCount(0);

  // Jump to the list by name, and the task is in it.
  await openPalette(page);
  await page.keyboard.type(listName);
  await expect(option(page, `${listName} List`)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/lists/${listId}$`));
  await expect(page.getByRole("link", { name: taskTitle })).toBeVisible();

  // Jump to the task by typing its title.
  await openPalette(page);
  await page.keyboard.type(taskTitle);
  await expect(option(page, new RegExp(`^#\\d+ ${taskTitle}`))).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/tasks\/\d+$/);
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(taskTitle);
});

test("the palette's actions: Today, Feed, a new doc, a search, and a new task from what was typed", async ({ page }) => {
  await page.goto("/docs");

  await openPalette(page);
  await page.keyboard.type("feed");
  await expect(option(page, "Go to Feed")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/feed$/);

  await openPalette(page);
  await page.keyboard.type("today");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/$/);

  // Arrow keys move through the options and wrap around.
  await openPalette(page);
  await expect(option(page, "New task N")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(option(page, "New doc")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("option").last()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const docTitle = unique("Palette doc");
  await expect(page.getByRole("dialog", { name: "New doc" }).getByLabel("Doc title")).toBeFocused();
  await page.keyboard.type(docTitle);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("Doc title", { exact: true })).toHaveValue(docTitle);

  // Something that matches nothing: the first choice is a full search for it.
  const nothing = unique("zzqx").replace(" ", "");
  await page.locator("body").click({ position: { x: 5, y: 5 } }); // leave the doc's fields first
  await openPalette(page);
  await page.keyboard.type(nothing);
  await expect(option(page, `Search everything for "${nothing}"`)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/search\\?q=${nothing}`));
  await expect(page.getByRole("searchbox", { name: "Search" })).toHaveValue(nothing);

  // The last choice turns what was typed into a new task's title.
  const taskTitle = unique("Typed first");
  await openPalette(page);
  await page.keyboard.type(taskTitle);
  await page.keyboard.press("ArrowUp");
  await expect(option(page, `New task "${taskTitle}"`)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "New task" }).getByLabel("Task title")).toHaveValue(taskTitle);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("palette-note")).toContainText(`Added "${taskTitle}"`);
});

test("Escape, Cmd-K again and a click outside all close the palette, and focus goes back", async ({ page }) => {
  const listId = await createList(page, unique("Focus list"));
  await page.goto(`/lists/${listId}`);
  const add = page.getByLabel("New task title");
  await add.focus();

  // Cmd-K works while typing in a plain field, and gives the field back afterwards.
  await openPalette(page);
  await page.keyboard.press("Escape");
  await expect(anyDialog(page)).toHaveCount(0);
  await expect(add).toBeFocused();

  await openPalette(page);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(anyDialog(page)).toHaveCount(0);
  await expect(add).toBeFocused();

  await openPalette(page);
  await page.mouse.click(5, 5);
  await expect(anyDialog(page)).toHaveCount(0);

  // Tab stays inside the palette.
  await openPalette(page);
  await page.keyboard.press("Tab");
  await expect(box(page)).toBeFocused();
  await page.keyboard.press("Escape");

  // The sidebar button opens it too.
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /Jump to/ }).click();
  await expect(palette(page)).toBeVisible();
});

test("one-key shortcuts: N for a new task in this list, / for search, ? for the list of shortcuts", async ({ page }) => {
  const listName = unique("Shortcut list");
  const other = unique("Other list");
  await createList(page, other);
  const listId = await createList(page, listName);
  await page.goto(`/lists/${listId}`);
  await expect(page.getByLabel("List name")).toHaveValue(listName);
  await page.getByRole("heading", { name: "Lists" }).or(page.locator("main")).first().click({ position: { x: 2, y: 2 } });

  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: "New task" });
  await expect(dialog.getByLabel("Task title")).toBeFocused();
  await expect(dialog.getByLabel("List").locator("option:checked")).toHaveText(listName); // the list we are in
  const taskTitle = unique("From the N key");
  await page.keyboard.type(taskTitle);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("palette-note")).toHaveText(`Added "${taskTitle}" to ${listName}.`);
  await expect(page.getByRole("link", { name: taskTitle })).toBeVisible();

  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toContainText("New task");
  await expect(help).toContainText("Go to search");
  await expect(help).toContainText("Mark the open task done");
  await page.keyboard.press("Escape");
  await expect(anyDialog(page)).toHaveCount(0);

  await page.keyboard.press("/");
  await expect(page).toHaveURL(/\/search$/);
  const search = page.getByRole("searchbox", { name: "Search" });
  await expect(search).toBeFocused();
  await expect(search).toHaveValue(""); // the slash itself was not typed into the box
  // On the search screen, / goes back to the box.
  await page.getByRole("heading", { name: "Search", exact: true }).click();
  await expect(search).not.toBeFocused();
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
});

test("D marks the open task done and not done, and shortcuts do not fire while typing in an editor", async ({ page }) => {
  const listId = await createList(page, unique("Typing list"));
  await page.goto(`/lists/${listId}`);
  const taskTitle = unique("Shortcut safe");
  await page.getByLabel("New task title").fill(taskTitle);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("link", { name: taskTitle }).click();
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(taskTitle);
  const status = page.getByLabel("Status");
  await expect(status).toHaveValue("todo");

  // Every shortcut letter, typed into the notes, the title and a comment: it is all just text.
  const keys = "n d / ? done and dusted";
  const notes = page.getByLabel("Notes");
  await notes.click();
  await page.keyboard.type(keys);
  await expect(notes).toHaveValue(keys);
  await expect(anyDialog(page)).toHaveCount(0);
  await expect(status).toHaveValue("todo");
  await expect(page).toHaveURL(/\/tasks\//);

  const title = page.getByLabel("Task title", { exact: true });
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" n/d?");
  await expect(title).toHaveValue(`${taskTitle} n/d?`);
  await expect(anyDialog(page)).toHaveCount(0);
  await title.fill(taskTitle);
  await page.keyboard.press("Enter");

  // A select is a field too: D there picks an option that starts with D, which is the browser's own doing.
  // Outside any field, D marks the task done.
  await page.getByRole("heading", { name: "Comments" }).click();
  await expect(status).toHaveValue("todo");
  await page.keyboard.press("d");
  await expect(status).toHaveValue("done");
  await page.keyboard.press("d");
  await expect(status).toHaveValue("todo");

  // With the shortcut list open, D does nothing to the task behind it.
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("d");
  await page.keyboard.press("Escape");
  await expect(anyDialog(page)).toHaveCount(0);
  await expect(status).toHaveValue("todo");

  // The same in a doc's editor.
  const docTitle = unique("Typing doc");
  await createDoc(page, docTitle);
  const body = page.getByLabel("Doc body");
  await body.click();
  await page.keyboard.type(keys);
  await expect(body).toHaveValue(keys);
  await expect(anyDialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/docs\//);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");

  // And in the feed's message box.
  await page.goto("/feed");
  const message = page.getByRole("textbox").last();
  await message.click();
  await page.keyboard.type("n/d?");
  await expect(message).toHaveValue("n/d?");
  await expect(anyDialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/feed$/);
});

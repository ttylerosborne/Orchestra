import { expect, test, type Page } from "@playwright/test";
import { createAgent, unique } from "./helpers";

type Item = { id: string; number: number; title: string };

/** A task to write in, and a task and a doc to link to. */
async function setup(page: Page) {
  const { headers } = await createAgent(page, "Picker Bot");
  const post = async (path: string, title: string) =>
    (await (await page.request.post(`/api/v1/${path}`, { headers, data: { title: unique(title) } })).json())[path === "docs" ? "doc" : "task"] as Item;
  return { source: await post("tasks", "Write here"), task: await post("tasks", "Water the fig"), doc: await post("docs", "Fig care") };
}
// The task page has dropdowns with task titles in them too, so look only in the picker.
const picker = (page: Page) => page.getByRole("listbox", { name: "Suggestions" });
const option = (page: Page, title: string) => picker(page).getByRole("option", { name: title });

test("in task notes, insert a task with the keyboard and a doc by tapping", async ({ page }) => {
  const { source, task, doc } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });

  await notes.pressSequentially(`First #${task.title}`);
  await expect(option(page, task.title)).toHaveAttribute("aria-selected", "true");
  await notes.press("Enter");
  await expect(notes).toHaveValue(`First #${task.number} `);

  await notes.pressSequentially(`then [[${doc.title}`);
  await option(page, doc.title).click();
  await expect(notes).toHaveValue(`First #${task.number} then [[doc:${doc.number}]] `);
  await expect(notes).toBeFocused();
  await expect(picker(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByTestId("notes-view").getByRole("link")).toHaveText([`#${task.number}`, doc.title]);
});

test("in a doc, insert a doc with the keyboard and a task by tapping", async ({ page }) => {
  const { task, doc } = await setup(page);
  await page.goto("/docs");
  const { headers } = await createAgent(page, "Second Picker Bot");
  const { doc: mine } = await (await page.request.post("/api/v1/docs", { headers, data: { title: unique("My plan") } })).json();
  await page.goto(`/docs/${mine.id}`);
  const body = page.getByLabel("Doc body");

  await body.pressSequentially(`[[doc:${doc.title}`);
  await expect(option(page, doc.title)).toBeVisible();
  await body.press("Tab");
  await expect(body).toHaveValue(`[[doc:${doc.number}]] `);

  await body.pressSequentially(`#${task.title}`);
  await option(page, task.title).click();
  await expect(body).toHaveValue(`[[doc:${doc.number}]] #${task.number} `);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");

  await page.goto(`/tasks/${task.id}`);
  await expect(page.getByTestId("backlinks").getByRole("link", { name: mine.title })).toBeVisible();
});

test("arrow keys move, Escape closes, and a finished number leaves Enter alone", async ({ page }) => {
  const { source, task, doc } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });

  // Both titles hold "fig", and the newest of each kind comes first.
  await notes.pressSequentially("#fig");
  await expect(option(page, task.title)).toBeVisible();
  await expect(option(page, doc.title)).toBeVisible();
  await notes.press("ArrowUp"); // wraps to the last one
  await expect(picker(page).getByRole("option").last()).toHaveAttribute("aria-selected", "true");
  await notes.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(notes).toHaveValue("#fig");

  await notes.fill("");
  await notes.pressSequentially(`#${task.number}`);
  await expect(option(page, task.title)).toBeVisible();
  await notes.press("Enter");
  await expect(notes).toHaveValue(`#${task.number}\n`);
});

test("Enter doesn't insert a result left over from what was typed before", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  const start = task.title.slice(0, 5);
  await notes.pressSequentially(`#${start}`);
  await expect(option(page, task.title)).toBeVisible();

  // From here no search comes back, so the list stays as it was.
  await page.route("**/suggest?*", () => {});
  await notes.pressSequentially("proof coat");
  await expect(option(page, task.title)).toBeVisible();
  await notes.press("Enter");
  await expect(notes).toHaveValue(`#${start}proof coat\n`);
});

test("the list opens by the line being typed, on screen", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  await notes.fill("A long line that wraps. ".repeat(30) + "\n".repeat(3));
  await notes.press("ControlOrMeta+End");
  await notes.pressSequentially(`#${task.title}`);
  await expect(option(page, task.title)).toBeInViewport({ ratio: 1 });

  const box = (await notes.boundingBox())!;
  const list = (await picker(page).boundingBox())!;
  // The line typed is the last one in the box, so the list touches the bottom part of it.
  const line = box.y + box.height - 24;
  expect(Math.min(Math.abs(list.y - line), Math.abs(list.y + list.height - line))).toBeLessThan(40);
});

test("comments have the picker too, and clear after sending", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const comment = page.getByLabel("New comment");
  await comment.pressSequentially(`#${task.title}`);
  await option(page, task.title).click();
  await expect(comment).toHaveValue(`#${task.number} `);
  await page.getByRole("button", { name: "Comment" }).click();
  await expect(page.getByTestId("comment").getByRole("link", { name: `#${task.number}` })).toBeVisible();
  await expect(comment).toHaveValue("");
});

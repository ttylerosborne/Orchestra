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

test("moving the cursor to an existing link leaves the arrows and Enter alone", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  await notes.fill(`See #${task.number}\nline two\nline three`);
  let searches = 0;
  page.on("request", (r) => void (r.url().includes("/suggest") && searches++));
  await notes.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await notes.press("End");
  await page.waitForTimeout(400); // longer than the picker waits before it searches
  await notes.press("ArrowDown");
  await notes.press("Enter");
  await expect(notes).toHaveValue(/^See #\d+\nline tw?o?\n/);
  expect(searches).toBe(0);
});

test("a signed out search leaves what was typed alone", async ({ page }) => {
  const { source } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const comment = page.getByLabel("New comment");
  await comment.pressSequentially("A long thought ");
  await page.context().clearCookies();
  const search = page.waitForResponse((r) => r.url().includes("/login"));
  await comment.pressSequentially("#po");
  await search;
  await page.waitForTimeout(300); // time for a reload to happen, if there were one
  await expect(comment).toHaveValue("A long thought #po");
});

test("picking inside an existing link replaces all of it, and undo brings it back", async ({ page }) => {
  const { source, doc } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  const old = `[[doc:${doc.title} old name]] tail`;
  await notes.fill(old);
  await notes.evaluate((el: HTMLTextAreaElement, at) => el.setSelectionRange(at, at), `[[doc:${doc.title}`.length - 1);
  await notes.press("Backspace");
  await option(page, doc.title).click();
  await expect(notes).toHaveValue(`[[doc:${doc.number}]] tail`);
  await notes.press("ControlOrMeta+z");
  await expect(notes).toHaveValue(/old name\]\] tail$/);
});

test("[[ right after a word still makes a link", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  await notes.pressSequentially(`Done.[[${task.title}`);
  await option(page, task.title).click();
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByTestId("notes-view").getByRole("link")).toHaveAttribute("href", /\/tasks\//);
});

test("Enter doesn't insert a task while the search for a doc is still running", async ({ page }) => {
  const { source } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  await notes.pressSequentially("[[");
  await expect(picker(page)).toBeVisible();
  await page.route("**/suggest?*", () => {});
  await notes.pressSequentially("doc:");
  await notes.press("Enter");
  await expect(notes).toHaveValue("[[doc:\n");
});

test("the list doesn't cover a search that wraps, and the arrows scroll it", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  await notes.evaluate((el) => (el.style.width = "160px"));
  await notes.pressSequentially(`Look #${task.title}`);
  await expect(option(page, task.title)).toBeVisible();
  const { lines, line } = await notes.evaluate((el: HTMLTextAreaElement) => {
    const line = parseFloat(getComputedStyle(el).lineHeight);
    el.style.minHeight = el.style.height = "0px";
    const lines = Math.round((el.scrollHeight - 2 * parseFloat(getComputedStyle(el).paddingTop)) / line);
    el.style.minHeight = el.style.height = "";
    return { lines, line };
  });
  expect(lines).toBeGreaterThan(1);
  const box = (await notes.boundingBox())!;
  const list = (await picker(page).boundingBox())!;
  expect(list.y).toBeGreaterThanOrEqual(box.y + lines * line);

  await notes.fill("");
  await notes.pressSequentially("[[");
  await expect(picker(page)).toBeVisible();
  await notes.press("ArrowUp");
  await expect(picker(page).getByRole("option").last()).toBeInViewport({ ratio: 0.9 });
});

test("a highlight from an earlier search doesn't carry over to a typed number", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  await notes.pressSequentially(`#${task.number}`);
  await expect(option(page, task.title)).toBeVisible();
  await page.route("**/suggest?*", () => {});
  await notes.press("Backspace");
  await notes.press("ArrowDown");
  await notes.press("ArrowUp");
  await notes.press("ArrowUp");
  await notes.pressSequentially(String(task.number).slice(-1));
  await notes.press("Enter");
  await expect(notes).toHaveValue(`#${task.number}\n`);
});

test("opening a doc with Windows line endings doesn't count as an edit", async ({ page }) => {
  const { headers } = await createAgent(page, "Windows Bot");
  const { doc } = await (await page.request.post("/api/v1/docs", { headers, data: { title: unique("From Windows"), body_md: "one\r\ntwo\r\n" } })).json();
  await page.goto(`/docs/${doc.id}`);
  await page.getByRole("button", { name: "Edit doc" }).click();
  await expect(page.getByLabel("Doc body")).toHaveValue("one\ntwo\n");
  await page.waitForTimeout(2500); // longer than autosave waits
  const after = await (await page.request.get(`/api/v1/docs/${doc.id}`, { headers })).json();
  expect(after.doc.body_md).toBe("one\r\ntwo\r\n");
  expect(after.doc.updated_at).toBe(doc.updated_at);
});

test("the list closes after a pick that changes nothing, and when the cursor moves", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  await notes.fill(`#${task.number} tail`);
  await notes.evaluate((el: HTMLTextAreaElement, at) => el.setSelectionRange(at, at), `#${task.number}`.length);
  await notes.press("Backspace");
  await notes.pressSequentially(String(task.number).slice(-1));
  await option(page, task.title).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(notes).toHaveValue(`#${task.number} tail`);

  await notes.fill("");
  await notes.pressSequentially(`#${task.title}`);
  await expect(option(page, task.title)).toBeVisible();
  await notes.press("ArrowLeft");
  await expect(picker(page)).toHaveCount(0);
});

test("a result for # isn't inserted for [[", async ({ page }) => {
  const { source, task } = await setup(page);
  await page.goto(`/tasks/${source.id}`);
  const notes = page.getByLabel("Notes", { exact: true });
  const word = task.title.split(" ")[0];
  await notes.pressSequentially(`#${word}`);
  await expect(option(page, task.title)).toBeVisible();
  await page.route("**/suggest?*", () => {});
  await notes.fill(`[[${word}`);
  await expect(picker(page)).toHaveCount(0);
});

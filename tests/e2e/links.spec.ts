import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgent, unique } from "./helpers";

type Headers = Record<string, string>;
type Item = { id: string; number: number; title: string };

const backlinks = (page: Page) => page.getByTestId("backlinks");

async function newTask(request: APIRequestContext, headers: Headers, title: string, notes_md = ""): Promise<Item> {
  return (await (await request.post("/api/v1/tasks", { headers, data: { title: unique(title), notes_md } })).json()).task;
}
async function newDoc(request: APIRequestContext, headers: Headers, title: string, body_md = ""): Promise<Item> {
  return (await (await request.post("/api/v1/docs", { headers, data: { title: unique(title), body_md } })).json()).doc;
}
async function backlinksOf(request: APIRequestContext, headers: Headers, kind: "tasks" | "docs", id: string): Promise<string[]> {
  const { backlinks } = await (await request.get(`/api/v1/${kind}/${id}`, { headers })).json();
  return backlinks.map((b: { type: string; number: number }) => `${b.type} ${b.number}`);
}

test("an agent's doc that links a task shows under the task, until the reference is removed", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Linker Bot");
  const task = await newTask(request, headers, "Fix the gate");
  const doc = await newDoc(request, headers, "Yard plan", `First do #${task.number}`);

  // From the task to the doc, and back through the link in the text.
  await page.goto(`/tasks/${task.id}`);
  await backlinks(page).getByRole("link", { name: doc.title }).click();
  await expect(page.getByLabel("Doc title", { exact: true })).toHaveValue(doc.title);
  await page.getByTestId("doc-view").getByRole("link", { name: `#${task.number}` }).click();
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(task.title);

  // Take the reference out in the editor.
  await backlinks(page).getByRole("link", { name: doc.title }).click();
  await page.getByRole("button", { name: "Edit doc" }).click();
  await page.getByLabel("Doc body").fill("Nothing to do");
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await page.goto(`/tasks/${task.id}`);
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(task.title);
  await expect(backlinks(page)).toHaveCount(0);
});

test("a doc shows the tasks that mention it in notes and comments", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Reader Bot");
  const doc = await newDoc(request, headers, "House rules");
  const task = await newTask(request, headers, "Welcome the sitter");

  await page.goto(`/tasks/${task.id}`);
  await page.getByLabel("Notes", { exact: true }).fill(`Send [[doc:${doc.title}]]`);
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByTestId("notes-view").getByRole("link", { name: doc.title })).toBeVisible();
  await page.getByLabel("New comment").fill(`Also see [[doc:${doc.number}]], not #999999`);
  await page.getByRole("button", { name: "Comment" }).click();
  await expect(page.getByTestId("comment").getByRole("link")).toHaveText([doc.title]); // 999999 doesn't exist, so it stays text

  // Mentioned twice by the same task, listed once.
  await page.getByTestId("comment").getByRole("link", { name: doc.title }).click();
  await expect(backlinks(page).getByRole("listitem")).toHaveCount(1);
  await expect(backlinks(page)).toContainText(`#${task.number}`);
  await expect(backlinks(page)).toContainText(task.title);
});

test("backlinks follow a doc's title, and leave out deleted things and the item itself", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Title Bot");
  const title = unique("Not written yet");
  const task = await newTask(request, headers, "Plan ahead", `Wait for [[doc:${title}]]`);
  const taskRef = [`task ${task.number}`];

  // The doc is created after the text that names it.
  const { doc } = await (await request.post("/api/v1/docs", { headers, data: { title, body_md: `I am [[doc:${title}]]` } })).json();
  const patch = (data: object) => request.patch(`/api/v1/docs/${doc.id}`, { headers, data });
  expect(await backlinksOf(request, headers, "docs", doc.id)).toEqual(taskRef);

  await patch({ title: `${title} v2` });
  expect(await backlinksOf(request, headers, "docs", doc.id)).toEqual([]);
  await patch({ title });
  expect(await backlinksOf(request, headers, "docs", doc.id)).toEqual(taskRef);

  await request.delete(`/api/v1/tasks/${task.id}`, { headers });
  expect(await backlinksOf(request, headers, "docs", doc.id)).toEqual([]);
});

test("a reference written while a doc is deleted works once the doc is restored", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Restorer Bot");
  const doc = await newDoc(request, headers, "Gone for now");
  await request.delete(`/api/v1/docs/${doc.id}`, { headers });
  const task = await newTask(request, headers, "Read it later", `See [[doc:${doc.number}]]`);

  await page.goto(`/tasks/${task.id}`);
  await expect(page.getByTestId("notes-view")).toContainText(`[[doc:${doc.number}]]`); // no link to a page that isn't there
  await expect(page.getByTestId("notes-view").getByRole("link")).toHaveCount(0);

  await request.post(`/api/v1/docs/${doc.id}/restore`, { headers });
  expect(await backlinksOf(request, headers, "docs", doc.id)).toEqual([`task ${task.number}`]);
  await page.reload();
  await expect(page.getByTestId("notes-view").getByRole("link", { name: doc.title })).toBeVisible();
});

test("every way of saving text updates its links", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Saver Bot");
  const target = await newTask(request, headers, "Target");
  const linked = () => backlinksOf(request, headers, "tasks", target.id);
  const text = `Do [[task:${target.number}]]`;
  const source = await newTask(request, headers, "Source");
  const doc = await newDoc(request, headers, "Source doc");

  await request.patch(`/api/v1/tasks/${source.id}`, { headers, data: { notes_md: text } });
  expect(await linked()).toEqual([`task ${source.number}`]);
  await request.patch(`/api/v1/tasks/${source.id}`, { headers, data: { status: "doing" } });
  expect(await linked(), "a change to something else keeps the links").toEqual([`task ${source.number}`]);
  await request.patch(`/api/v1/tasks/${source.id}`, { headers, data: { notes_md: "" } });
  expect(await linked()).toEqual([]);

  const saves: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
    [
      "PATCH a doc",
      () => request.patch(`/api/v1/docs/${doc.id}`, { headers, data: { body_md: text } }),
      () => request.patch(`/api/v1/docs/${doc.id}`, { headers, data: { body_md: "" } }),
    ],
    [
      "save a doc by title",
      () => request.put("/api/v1/docs", { headers, data: { title: doc.title, body_md: text } }),
      () => request.put("/api/v1/docs", { headers, data: { title: doc.title, body_md: "" } }),
    ],
    [
      "autosave a doc",
      () => request.put(`/api/v1/docs/${doc.id}/body`, { headers, data: { body_md: text } }),
      () => request.put(`/api/v1/docs/${doc.id}/body`, { headers, data: { body_md: "" } }),
    ],
  ];
  for (const [name, add, remove] of saves) {
    await add();
    expect(await linked(), name).toEqual([`doc ${doc.number}`]);
    await remove();
    expect(await linked(), name).toEqual([]);
  }
});

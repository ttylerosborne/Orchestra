import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgent, createList, unique } from "./helpers";

type Headers = { authorization: string };

let n = 0;
/** A made-up word no other test uses, so each test sees only its own results in the shared database. */
function word(stem: string) {
  n += 1;
  return `${stem}${Date.now().toString(36)}${"abcdefghij"[n % 10]}x`;
}

function api(request: APIRequestContext, headers: Headers) {
  const send = async (url: string, data: unknown) => {
    const res = await request.post(url, { headers, data });
    expect(res.status(), url).toBe(201);
    return res.json();
  };
  return {
    task: async (data: Record<string, unknown>) => (await send("/api/v1/tasks", data)).task as { id: string; number: number },
    doc: async (data: Record<string, unknown>) => (await send("/api/v1/docs", data)).doc as { id: string; number: number },
    comment: async (taskId: string, body_md: string) => (await send(`/api/v1/tasks/${taskId}/comments`, { body_md })).comment as { id: string },
    message: async (body_md: string) => (await send("/api/v1/messages", { body_md })).message as { id: string },
  };
}

/** Search is in the sidebar on the Mac and in the tab bar on the iPhone. */
async function openSearch(page: Page, isMobile: boolean) {
  await page.goto("/");
  await page.getByRole("navigation", { name: isMobile ? "Tabs" : "Main" }).getByRole("link", { name: "Search", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Search", exact: true })).toBeVisible();
}

const box = (page: Page) => page.getByRole("searchbox", { name: "Search" });
const results = (page: Page) => page.getByTestId("search-result");
const filter = (page: Page, name: string) => page.getByRole("group", { name: "Show" }).getByRole("button", { name: new RegExp(`^${name}`) });

test("search as you type, filter by type, and open a comment right on that comment", async ({ page, request, isMobile }) => {
  const listName = unique("Zoo shelf");
  const listId = await createList(page, listName);
  const { headers } = await createAgent(page, "Search Bot");
  const make = api(request, headers);
  const w = word("zebra");

  const task = await make.task({ title: `Feed the ${w}`, list_id: listId, notes_md: "Twice a day" });
  const doc = await make.doc({ title: "Animal facts", body_md: `The ${w} has stripes.`, list_id: listId });
  await make.message(`Has anyone seen the ${w}?`);
  // A long comment thread, with the one we want in the middle, far below the fold.
  const filler = "Nothing to see in this comment.\n\n".repeat(4);
  for (let i = 0; i < 6; i++) await make.comment(task.id, filler);
  const comment = await make.comment(task.id, `The ${w} ate well today`);
  for (let i = 0; i < 6; i++) await make.comment(task.id, filler);

  await openSearch(page, isMobile);
  await expect(box(page)).toBeFocused();
  await expect(page.getByText("Searches you open a result from show up here")).toBeVisible();

  // No Enter: results come while typing, even before the word is finished.
  await box(page).pressSequentially(w.slice(0, -2));
  await expect(results(page)).toHaveCount(4);
  await expect(filter(page, "All")).toHaveText("All4");
  for (const [name, count] of [["Tasks", 1], ["Docs", 1], ["Comments", 1], ["Messages", 1]] as const) {
    await expect(filter(page, name)).toHaveText(`${name}${count}`);
  }

  // Each result says what it is and where it lives, and marks the word that matched.
  const taskRow = results(page).filter({ hasText: `Feed the ${w}` }).and(page.locator('[data-type="task"]'));
  await expect(taskRow).toContainText(`#${task.number}`);
  await expect(taskRow.getByTestId("result-place")).toHaveText(listName);
  const docRow = page.locator('[data-testid="search-result"][data-type="doc"]');
  await expect(docRow.getByTestId("result-place")).toHaveText(`Docs, ${listName}`);
  await expect(docRow.locator("mark")).toHaveText(w);
  const messageRow = page.locator('[data-testid="search-result"][data-type="message"]');
  await expect(messageRow.getByTestId("result-place")).toHaveText("Feed");
  await expect(messageRow).toContainText("Search Bot");

  // Filter to docs, then to comments. The address follows, so a reload keeps the same view.
  await filter(page, "Docs").click();
  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText("Animal facts");
  await expect(results(page).getByRole("link")).toHaveAttribute("href", `/docs/${doc.number}`);
  await filter(page, "Comments").click();
  await expect(results(page)).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp(`/search\\?q=${w.slice(0, -2)}&type=comment$`));
  await page.reload();
  await expect(box(page)).toHaveValue(w.slice(0, -2));
  await expect(filter(page, "Comments")).toHaveAttribute("aria-pressed", "true");
  const commentRow = results(page);
  await expect(commentRow).toHaveCount(1);
  await expect(commentRow).toContainText(`Comment on Feed the ${w}`);
  await expect(commentRow.getByTestId("result-place")).toHaveText(`#${task.number} in ${listName}`);

  // Opening it lands on the comment itself, scrolled into view and marked.
  await commentRow.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}#comment-${comment.id}$`));
  const landed = page.locator(`#comment-${comment.id}`);
  await expect(landed).toContainText(`The ${w} ate well today`);
  await expect(landed).toBeInViewport({ ratio: 0.9 });
  await expect(landed).toHaveAttribute("data-focused", "true");
  await expect(page.locator("[data-focused]")).toHaveCount(1);
});

test("a message result opens the feed on that message, even an old one", async ({ page, request, isMobile }) => {
  const { headers } = await createAgent(page, "Old News Bot");
  const make = api(request, headers);
  const w = word("ocelot");
  const top = await make.message("Morning notes");
  const reply = (await (await request.post("/api/v1/messages", { headers, data: { body_md: `The ${w} is back`, reply_to_id: top.id } })).json()).message as { id: string };
  // More than one page of newer threads, so the feed would not normally have loaded it.
  for (let i = 0; i < 25; i++) await make.message(`Later thread ${i}`);

  await openSearch(page, isMobile);
  await box(page).fill(w);
  await expect(results(page)).toHaveCount(1);
  await results(page).getByRole("link").click();

  await expect(page).toHaveURL(new RegExp(`/feed\\?message=${reply.id}$`));
  const landed = page.locator(`#m-${reply.id}`);
  await expect(landed).toContainText(`The ${w} is back`);
  await expect(landed).toBeInViewport({ ratio: 0.9 });
  await expect(landed).toHaveAttribute("data-focused", "true");
  // The rest of the feed is still there, newest at the end.
  await expect(page.getByTestId("thread").last()).toContainText("Later thread 24");

  // A link to a message that doesn't exist just opens the feed at the newest.
  await page.goto("/feed?message=00000000-0000-4000-8000-000000000000");
  await expect(page.getByTestId("thread").last()).toBeInViewport();
  await expect(page.locator("[data-focused]")).toHaveCount(0);
});

test("recent searches are remembered on this device and can be cleared", async ({ page, request, isMobile }) => {
  const { headers } = await createAgent(page, "Memory Bot");
  const make = api(request, headers);
  const [first, second] = [word("heron"), word("magpie")];
  const one = await make.task({ title: `Count the ${first}` });
  await make.task({ title: `Count the ${second}` });
  const recent = page.getByRole("region", { name: "Recent searches" });

  // Opening a result remembers the search. So does pressing Enter.
  await openSearch(page, isMobile);
  await box(page).fill(first);
  await results(page).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${one.number}$`));
  await openSearch(page, isMobile);
  await box(page).fill(second);
  await expect(results(page)).toHaveCount(1);
  await box(page).press("Enter");
  // Typing without opening anything is not remembered.
  await box(page).fill("only looking");
  await box(page).fill("");

  await expect(recent.getByRole("button")).toHaveText([second, first, "Clear"].sort((a) => (a === "Clear" ? -1 : 0)));
  await page.reload();
  await expect(recent.getByRole("listitem")).toHaveText([second, first]);

  // Tapping one runs it again.
  await recent.getByRole("button", { name: first }).click();
  await expect(box(page)).toHaveValue(first);
  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText(`Count the ${first}`);

  await box(page).fill("");
  await recent.getByRole("button", { name: "Clear" }).click();
  await expect(recent.getByRole("listitem")).toHaveCount(0);
  await page.reload();
  await expect(recent.getByRole("listitem")).toHaveCount(0);
  await expect(page.getByText("Searches you open a result from show up here")).toBeVisible();
});

test("done tasks stay out until asked for, a task number jumps to the task, and a half-typed word still finds things", async ({ page, request, isMobile }) => {
  const { headers } = await createAgent(page, "Done Bot");
  const make = api(request, headers);
  const w = word("walrus");
  const done = await make.task({ title: `Wash the ${w}`, status: "done" });
  await make.task({ title: `${w} meeting`, notes_md: "<img src=x onerror=alert(1)> **bold** notes" });

  await openSearch(page, isMobile);
  await box(page).fill(`wash ${w}`);
  await expect(page.getByText("Nothing found. Done tasks and archived lists are not included.")).toBeVisible();
  await page.getByLabel("Include done tasks and archived lists").check();
  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText("Done");
  await expect(page).toHaveURL(/all=1$/);
  await page.reload();
  await expect(page.getByLabel("Include done tasks and archived lists")).toBeChecked();
  await expect(results(page)).toHaveCount(1);
  await page.getByLabel("Include done tasks and archived lists").uncheck();
  await expect(results(page)).toHaveCount(0);

  // "meeti" is not a whole word, so search says which shorter word it used.
  await box(page).fill(`${w} meeti`);
  await expect(page.getByTestId("loosened")).toHaveText(`Nothing for “${w} meeti”. Showing results for “${w} meet”.`);
  await expect(results(page)).toHaveCount(1);
  // Notes show as plain text. Nothing in them is treated as HTML.
  await expect(results(page).getByTestId("snippet")).toHaveText("<img src=x onerror=alert(1)> **bold** notes");
  await expect(results(page).locator("img")).toHaveCount(0);

  // A filter with nothing in it says where the results are.
  await filter(page, "Docs").click();
  await expect(page.getByText("Nothing of this kind. All has 1.")).toBeVisible();
  await filter(page, "All").click();

  // A task number and Enter goes straight there, done or not.
  await box(page).fill(`#${done.number}`);
  await expect(results(page).first()).toContainText(`Wash the ${w}`);
  await box(page).press("Enter");
  await expect(page).toHaveURL(new RegExp(`/tasks/${done.number}$`));
});

test("a long list of results loads more on request", async ({ page, request, isMobile }) => {
  const { headers } = await createAgent(page, "Many Bot");
  const make = api(request, headers);
  const w = word("gannet");
  for (let i = 0; i < 23; i++) await make.task({ title: `${w} number ${i}` });

  await openSearch(page, isMobile);
  await box(page).fill(w);
  await expect(results(page)).toHaveCount(20);
  await expect(filter(page, "Tasks")).toHaveText("Tasks23");
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(results(page)).toHaveCount(23);
  await expect(page.getByRole("button", { name: "Show more" })).toHaveCount(0);
  // No result is listed twice.
  const titles = await results(page).locator(".font-medium").allTextContents();
  expect(new Set(titles).size).toBe(23);
});

test("the search screen and its data need a sign-in", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/search?q=anything");
  await expect(page).toHaveURL(/\/login/);
  const data = await context.request.get("/search/data?q=anything", { maxRedirects: 0 });
  expect(data.status()).not.toBe(200);
  await context.close();
});

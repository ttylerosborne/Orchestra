import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgent, createList, nyDate, unique } from "./helpers";

// Every screen, the way it looks when opened from the iPhone's Home Screen: the whole display is the page, with the
// clock over the top 59px and the home bar over the bottom 34px. A test browser has no notch, so the page is told those sizes.
const TOP = 59;
const BOTTOM = 34;

test.skip(({ isMobile }) => !isMobile, "phone only");
test.use({ viewport: { width: 393, height: 852 } });

/** One of everything, so no screen is empty. */
async function seed(page: Page, request: APIRequestContext) {
  const { headers, handle } = await createAgent(page, "Phone Bot");
  const listId = await createList(page, unique("Phone"));
  const post = async (path: string, data: object) => {
    const res = await request.post(`/api/v1${path}`, { headers, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  const long = "A task with a title that is far too long to fit on one line of any phone that was ever made";
  const { task } = await post("/tasks", { title: long, list_id: listId, priority: "urgent", due_date: nyDate(-1), status: "doing", notes_md: "Some notes" });
  await post("/tasks", { title: "Second task", list_id: listId, due_date: nyDate(0) });
  await post("/tasks", { title: "A subtask", parent_id: task.id });
  const { task: gone } = await post("/tasks", { title: "Deleted task", list_id: listId });
  expect((await request.delete(`/api/v1/tasks/${gone.id}`, { headers })).ok()).toBe(true);
  await post(`/tasks/${task.id}/comments`, { body_md: `A comment about #${task.number}` });
  const { doc } = await post("/docs", { title: `Doc ${long}`, body_md: `First version, see #${task.number}`, list_id: listId });
  expect((await request.patch(`/api/v1/docs/${doc.id}`, { headers, data: { body_md: "Second version" } })).ok()).toBe(true);
  const { message } = await post("/messages", { body_md: `Hello from @${handle}` });
  await post("/messages", { body_md: "A reply", reply_to_id: message.id });
  await post("/requests", { kind: "decide", question: "Which one?", choices: ["This", "That"], about_type: "task", about_id: task.id });
  // Leaves a line in the error log.
  expect((await request.get(`/api/v1/tasks/${crypto.randomUUID()}`, { headers })).status()).toBe(404);
  return { listId, task, doc };
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.addStyleTag({ content: `:root { --safe-top: ${TOP}px; --safe-bottom: ${BOTTOM}px; }` });
}

/** Everything that can be tapped but is smaller than 44 by 44. A link inside a sentence is allowed to be. */
const tooSmall = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("a[href], button, input:not([type=hidden]), select, textarea, summary")) {
      if (!el.checkVisibility({ visibilityProperty: true }) || el.matches(".sr-only")) continue;
      const inSentence = el.matches("a") && getComputedStyle(el).display === "inline" && el.parentElement!.textContent!.trim() !== el.textContent!.trim();
      if (inSentence) continue;
      const small = el.matches("[type=checkbox], [type=radio]") ? el.closest("label")! : el.matches(".stretched") ? (el.offsetParent as HTMLElement) : el;
      const { width, height } = small.getBoundingClientRect();
      if (width < 43.9 || height < 43.9) found.push(`${el.tagName} "${el.getAttribute("aria-label") ?? el.textContent}" is ${Math.round(width)} by ${Math.round(height)}`);
    }
    return found;
  });

test("every screen fits a phone, clears the clock and the home bar, and is big enough to tap", async ({ page, request }) => {
  const { listId, task, doc } = await seed(page, request);
  await page.goto(`/docs/${doc.id}`);
  const history = (await page.getByRole("link", { name: "See the version before" }).first().getAttribute("href"))!;

  for (const path of ["/", "/needs-me", "/feed", "/lists", `/lists/${listId}`, `/tasks/${task.id}`, "/docs", `/docs/${doc.id}`, history, "/search?q=task", "/settings", "/settings/errors", "/trash"]) {
    await test.step(path.replace(/[0-9a-f-]{36}/, "..."), async () => {
      await open(page, path);
      const main = page.getByRole("main");
      const first = main.locator("h1, nav, form").first();
      await expect(first).toBeVisible();
      if (path === "/settings/errors") await expect(page.getByTestId("error-row").first()).toBeVisible();
      expect((await first.boundingBox())!.y, "starts below the clock").toBeGreaterThanOrEqual(TOP);

      // Open everything that folds, so what is inside gets measured too.
      await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth), "no sideways scrolling").toBeLessThanOrEqual(393);
      expect.soft(await tooSmall(page)).toEqual([]);

      const tabs = (await page.getByRole("navigation", { name: "Tabs" }).boundingBox())!;
      expect(tabs.y + tabs.height, "the tab bar is above the home bar").toBeLessThanOrEqual(852 - BOTTOM);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const end = path === "/feed" ? page.getByTestId("composer") : main.locator(":scope > div");
      const box = (await end.boundingBox())!;
      expect(box.y + box.height, "the end is not behind the tab bar").toBeLessThanOrEqual(tabs.y);
    });
  }
});

test("the sign-in screen fits a phone and is big enough to tap", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await open(page, "/login");
  await expect(page.getByLabel("Password")).toBeVisible();
  expect(await tooSmall(page)).toEqual([]);
  await context.close();
});

test("held sideways, the notch does not cover anything and everything is still big enough to tap", async ({ page, request }) => {
  const { listId, task, doc } = await seed(page, request);
  await page.setViewportSize({ width: 852, height: 393 });
  for (const path of [`/lists/${listId}`, `/tasks/${task.id}`, `/docs/${doc.id}`, "/feed", "/settings"]) {
    await page.goto(path);
    expect.soft(await tooSmall(page), path).toEqual([]);
  }
  await page.goto("/");
  await page.addStyleTag({ content: ":root { --safe-left: 59px; --safe-right: 59px; }" });
  const nav = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
  expect(nav.x).toBeGreaterThanOrEqual(59);
  const main = (await page.getByRole("main").boundingBox())!;
  expect(main.x + main.width).toBeLessThanOrEqual(852 - 59);
});

test("a task opens from anywhere in its row, not only its title", async ({ page, request }) => {
  const { listId, task } = await seed(page, request);
  await page.goto(`/lists/${listId}`);
  const small = page.getByTestId("task-row").filter({ hasText: task.title }).getByText(`#${task.number}`);
  const box = (await small.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page).toHaveURL(`/tasks/${task.id}`);
});

test("the message box sits on top of the keyboard, and the tab bar gets out of the way", async ({ page }) => {
  await page.goto("/feed");
  const tabs = page.getByRole("navigation", { name: "Tabs" });
  await expect(tabs).toBeVisible();
  // What Safari reports while the keyboard covers the bottom 336px.
  const keyboard = (height: number) =>
    page.evaluate((h) => {
      const vv = window.visualViewport!;
      Object.defineProperty(vv, "height", { configurable: true, get: () => h });
      vv.dispatchEvent(new Event("resize"));
    }, height);
  // Again until the page's code has loaded and is listening.
  await expect(async () => {
    await keyboard(852 - 336);
    await expect(tabs).toBeHidden({ timeout: 500 });
  }).toPass();
  const box = (await page.getByTestId("composer").boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(852 - 336);
  await keyboard(852);
  await expect(tabs).toBeVisible();
});

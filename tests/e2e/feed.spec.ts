import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { addTask, createAgent, createList, unique } from "./helpers";

type Headers = { authorization: string };

// The feed checks for new messages every 4 seconds.
const live = { timeout: 12_000 };

async function inbox(request: APIRequestContext, headers: Headers) {
  const res = await request.get("/api/v1/inbox", { headers });
  return (await res.json()).mentions as { id: string; message: { id: string; body_md: string } }[];
}

async function post(request: APIRequestContext, headers: Headers, body_md: string, reply_to_id?: string) {
  const res = await request.post("/api/v1/messages", { headers, data: { body_md, reply_to_id } });
  expect(res.status()).toBe(201);
  return (await res.json()).message as { id: string };
}

const thread = (page: Page, text: string) => page.getByTestId("thread").filter({ hasText: text });

test("mention an agent, watch it see and answer, then reply in the thread", async ({ page, request }) => {
  const { handle, headers } = await createAgent(page, "Feed Bot");
  await page.goto("/feed");
  const box = page.getByLabel("Message", { exact: true });

  // Typing @ and part of the handle offers the agent. Enter inserts it.
  await box.pressSequentially(`@${handle}`);
  await expect(page.getByRole("option", { name: `@${handle}` })).toBeVisible();
  await box.press("Enter");
  await expect(box).toHaveValue(`@${handle} `);
  const question = unique("can you check the porch light?");
  await box.pressSequentially(question);
  await box.press("ControlOrMeta+Enter");

  const state = thread(page, question).getByTestId("mention-state").first();
  await expect(state).toHaveText(`@${handle} sent`);
  await expect(box).toHaveValue("");

  // The agent works over the API, and the open page keeps up without a reload.
  const [mention] = await inbox(request, headers);
  expect(mention.message.body_md).toBe(`@${handle} ${question}`);
  await request.patch(`/api/v1/inbox/${mention.id}`, { headers, data: { status: "seen" } });
  await expect(state).toHaveText(`@${handle} seen`, live);

  const answer = unique("It works");
  await post(request, headers, `${answer}, **all good**`, mention.message.id);
  await expect(state).toHaveText(`@${handle} replied`, live);
  const replies = thread(page, question).getByRole("list", { name: "Replies" });
  await expect(replies.getByTestId("message")).toHaveCount(1);
  await expect(replies).toContainText("Feed Bot");
  await expect(replies.locator("strong")).toHaveText("all good");

  // Replying to an agent mentions it, so it hears about the reply.
  await replies.getByRole("button", { name: "Reply" }).click();
  await expect(page.getByTestId("composer")).toContainText("Replying to Feed Bot");
  await expect(box).toHaveValue(`@${handle} `);
  await box.fill(`@${handle} thank you`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(replies.getByTestId("message")).toHaveCount(2);
  await expect(replies.getByTestId("message").last()).toContainText("Tyler");
  expect((await inbox(request, headers)).map((m) => m.message.body_md)).toEqual([`@${handle} thank you`]);
});

test("a failed delivery shows its error on tap", async ({ page, request }) => {
  const asker = await createAgent(page, "Asker");
  const broken = await createAgent(page, "Broken Bot");
  const text = unique("Are you up?");
  const { id } = await post(request, asker.headers, `@${broken.handle} ${text}`);
  const sql = postgres(TEST_DB, { max: 1 });
  await sql`update mentions set status = 'failed', last_error = 'HTTP 500 from the webhook' where message_id = ${id}`;
  await sql.end();

  await page.goto("/feed");
  const state = thread(page, text).getByTestId("mention-state");
  await expect(state).toHaveText(`@${broken.handle} failed`);
  await state.getByRole("button").click();
  await expect(state).toContainText("HTTP 500 from the webhook");
});

test("typing # finds a task by tap and links it", async ({ page }) => {
  await createList(page, unique("Feed links"));
  const title = unique("Renew the 50% off coupon");
  await addTask(page, title);

  await page.goto("/feed");
  const box = page.getByLabel("Message", { exact: true });
  const text = unique("Look at");
  await box.pressSequentially(`${text} #${title.slice(0, 16)}`);
  await page.getByRole("option", { name: title }).click();
  await expect(box).toHaveValue(new RegExp(`^${text} #\\d+ $`));
  await page.getByRole("button", { name: "Send" }).click();

  await thread(page, text).getByRole("link", { name: /^#\d+$/ }).click();
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(title);
});

test("opens at the newest message, and older ones load on scroll up", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Chatty Bot");
  const run = unique("Note");
  for (let n = 1; n <= 45; n++) await post(request, headers, `${run} number ${n}.`);

  await page.goto("/feed");
  await expect(page.getByText(`${run} number 45.`)).toBeInViewport();
  await expect(page.getByText(`${run} number 1.`)).toHaveCount(0);

  const feed = page.getByTestId("feed");
  await expect(async () => {
    await feed.evaluate((el) => (el.scrollTop = 0));
    await expect(page.getByText(`${run} number 1.`)).toHaveCount(1, { timeout: 500 });
  }).toPass();
  const order = await page.getByTestId("thread").filter({ hasText: run }).allTextContents();
  expect(order.map((t) => Number(/number (\d+)\./.exec(t)![1]))).toEqual(Array.from({ length: 45 }, (_, i) => i + 1));

  // While reading older messages, a new one doesn't move the page. A button leads to it.
  await feed.evaluate((el) => (el.scrollTop = el.scrollHeight / 2));
  const late = await post(request, headers, `${run} arrived late`);
  await page.getByRole("button", { name: "New messages" }).click(live);
  await expect(page.locator(`#m-${late.id}`)).toBeInViewport();
});

test("the composer stays on screen above the tab bar", async ({ page, isMobile }) => {
  await page.goto("/feed");
  const composer = (await page.getByTestId("composer").boundingBox())!;
  const bottom = composer.y + composer.height;
  if (isMobile) {
    const tabs = (await page.getByRole("navigation", { name: "Tabs" }).boundingBox())!;
    expect(Math.abs(bottom - tabs.y)).toBeLessThanOrEqual(1);
  } else {
    expect(bottom).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
  const size = await page.getByLabel("Message", { exact: true }).evaluate((el) => getComputedStyle(el).fontSize);
  expect(parseFloat(size)).toBeGreaterThanOrEqual(16);
});

test("typing straight after picking a suggestion keeps the letters in order", async ({ page }) => {
  // A busy device: animation frames come late.
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => window.setTimeout(() => real(callback), 200);
  });
  const { handle } = await createAgent(page, "Quick Bot");
  await page.goto("/feed");
  const box = page.getByLabel("Message", { exact: true });

  // Picked in the middle of a message, so the cursor has to land before "today", not at the end.
  await box.fill(" today");
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0)); // the Home key only scrolls on a Mac
  await box.pressSequentially(`@${handle}`);
  await expect(page.getByRole("option", { name: `@${handle}` })).toBeVisible();
  await box.press("Enter");
  await box.pressSequentially("can you check ", { delay: 40 });
  await expect(box).toHaveValue(`@${handle} can you check today`);
});

test("words typed before the page has finished loading can be sent", async ({ page }) => {
  let load = () => {};
  const loaded = new Promise<void>((done) => (load = done));
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await loaded;
    await route.continue();
  });
  await page.goto("/feed", { waitUntil: "commit" });
  const early = unique("typed early");
  await page.getByLabel("Message", { exact: true }).fill(early);
  load();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(thread(page, early)).toBeVisible();
});

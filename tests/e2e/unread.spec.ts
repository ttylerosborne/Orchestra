import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgent, unique } from "./helpers";

type Headers = { authorization: string };

const replies = (page: Page) => page.getByTestId("section-agent-replies");
const count = (page: Page, isMobile: boolean) => page.getByRole("navigation", { name: isMobile ? "Tabs" : "Main" }).getByTestId("feed-count");

async function post(request: APIRequestContext, headers: Headers, body_md: string, reply_to_id?: string) {
  const res = await request.post("/api/v1/messages", { headers, data: { body_md, reply_to_id } });
  expect(res.status()).toBe(201);
  return (await res.json()).message as { id: string };
}

async function ownerHandle(request: APIRequestContext, headers: Headers): Promise<string> {
  const { actors } = await (await request.get("/api/v1/actors", { headers })).json();
  return actors.find((a: { kind: string }) => a.kind === "human").handle;
}

/** Opens the feed and waits until everything in it counts as read. */
async function readFeed(page: Page, isMobile: boolean) {
  await page.goto("/feed");
  await expect(count(page, isMobile)).toHaveCount(0);
}

test("an agent's reply shows on Today until Tyler opens the feed", async ({ page, request, isMobile }) => {
  const agent = await createAgent(page, "Reply Bot");
  await readFeed(page, isMobile);
  const question = unique("is the gate shut?");
  await page.getByLabel("Message", { exact: true }).fill(`@${agent.handle} ${question} `);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("message").filter({ hasText: question })).toBeVisible();
  const [mention] = (await (await request.get("/api/v1/inbox", { headers: agent.headers })).json()).mentions;

  await page.goto("/");
  await expect(replies(page)).toHaveCount(0);
  const answer = unique("Yes, it is shut");
  const { id } = await post(request, agent.headers, answer, mention.message.id);
  // A message that isn't for him doesn't count.
  const chatter = unique("Note to self");
  await post(request, agent.headers, chatter);

  await page.goto("/");
  await expect(replies(page)).toContainText(answer);
  await expect(replies(page)).not.toContainText(chatter);
  await expect(count(page, isMobile)).toHaveText("1 unread");
  const today = async () => (await (await request.get("/api/v1/today", { headers: agent.headers })).json()).agent_replies.map((m: { id: string }) => m.id);
  expect(await today()).toEqual([id]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await replies(page).getByRole("link", { name: answer }).click();
  await expect(page).toHaveURL(new RegExp(`/feed\\?message=${id}`));
  await expect(page.getByTestId("message").filter({ hasText: answer })).toBeVisible();
  await expect(count(page, isMobile)).toHaveCount(0);
  await page.getByRole("navigation", { name: isMobile ? "Tabs" : "Main" }).getByRole("link", { name: "Today", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await expect(replies(page)).toHaveCount(0);
  expect(await today()).toEqual([]);
});

test("a mention of Tyler counts, and Today picks it up when he comes back to it", async ({ page, request, isMobile }) => {
  const agent = await createAgent(page, "Caller");
  await readFeed(page, isMobile);
  await page.goto("/");
  await expect(replies(page)).toHaveCount(0);
  const text = unique("the plumber is here");
  await post(request, agent.headers, `@${await ownerHandle(request, agent.headers)} ${text}`);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(count(page, isMobile)).toHaveText("1 unread");
  await expect(replies(page)).toContainText(text);
});

test("opening an older reply leaves the newer ones unread until he scrolls down to them", async ({ page, request, isMobile }) => {
  const agent = await createAgent(page, "Long Bot");
  await readFeed(page, isMobile);
  const owner = await ownerHandle(request, agent.headers);
  const [first, second] = [unique("first news"), unique("second news")];
  await post(request, agent.headers, `@${owner} ${first}`);
  await post(request, agent.headers, `Log\n\n${"- a line\n".repeat(80)}`);
  await post(request, agent.headers, `@${owner} ${second}`);

  await page.goto("/");
  await expect(replies(page).getByRole("link")).toHaveText([new RegExp(first), new RegExp(second)]);
  await replies(page).getByRole("link", { name: first }).click();
  await expect(page.getByTestId("message").filter({ hasText: first })).toBeInViewport();
  await expect(count(page, isMobile)).toHaveText("1 unread");
  await page.getByTestId("feed").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(count(page, isMobile)).toHaveCount(0);
});

test("the app icon shows the count where the browser can", async ({ page, request, isMobile }) => {
  const agent = await createAgent(page, "Badge Bot");
  await readFeed(page, isMobile);
  await page.addInitScript(() => {
    const badges: number[] = [];
    Object.assign(window, { badges });
    Object.defineProperty(navigator, "setAppBadge", { value: async (n: number) => void badges.push(n) });
  });
  await post(request, agent.headers, `@${await ownerHandle(request, agent.headers)} ping`);
  const last = () => page.evaluate(() => (window as unknown as { badges: number[] }).badges.at(-1));
  await page.goto("/");
  await expect.poll(last).toBe(1);
  await page.goto("/feed");
  await expect.poll(last).toBe(0);
});

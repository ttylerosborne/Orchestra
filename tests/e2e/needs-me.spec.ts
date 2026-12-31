import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { signInApp } from "./oauth-helpers";
import { createAgent, revokeAgent, unique } from "./helpers";

type Agent = Awaited<ReturnType<typeof createAgent>>;
type Json = Record<string, unknown>;

const card = (page: Page, question: string) => page.getByTestId("request").filter({ hasText: question });
const answered = (page: Page, question: string) => page.getByTestId("answered-request").filter({ hasText: question });
const count = (page: Page, isMobile: boolean) => page.getByRole("navigation", { name: isMobile ? "Tabs" : "Main" }).getByTestId("needs-me-count");

async function createTask(request: APIRequestContext, agent: Agent, title = unique("Fix the gate")) {
  const res = await request.post("/api/v1/tasks", { headers: agent.headers, data: { title } });
  return (await res.json()).task as { id: string; number: number; title: string };
}

async function ask(request: APIRequestContext, agent: Agent, data: Json) {
  const res = await request.post("/api/v1/requests", { headers: agent.headers, data });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).request as { id: string };
}

async function read(request: APIRequestContext, agent: Agent, id: string) {
  return (await (await request.get(`/api/v1/requests/${id}`, { headers: agent.headers })).json()).request;
}

const inbox = async (request: APIRequestContext, agent: Agent, query = "") =>
  (await (await request.get(`/api/v1/inbox${query}`, { headers: agent.headers })).json()).mentions;

test("an agent asks yes or no, Tyler taps Yes, and the agent reads the answer", async ({ page, request, isMobile }) => {
  const agent = await createAgent(page, "Gate Bot");
  const other = await createAgent(page, "Bystander");
  const task = await createTask(request, agent);
  // A handle in the question is not Tyler calling that agent.
  const question = `${unique("Buy a new latch?")} @${other.handle} thinks so`;
  const openNow = async () => (await (await request.get("/api/v1/today", { headers: agent.headers })).json()).open_requests as number;
  const before = await openNow(); // other tests leave some
  const { id } = await ask(request, agent, { kind: "decide", question, about_type: "task", about_id: String(task.number) });

  await page.goto("/");
  await expect(count(page, isMobile)).toHaveText(`${before + 1} open`);
  await page.getByTestId("needs-me-banner").click();
  await expect(page.getByRole("heading", { name: "Needs me" })).toBeVisible();
  const decide = page.getByTestId("needs-me-decide");
  await expect(decide.getByTestId("request").filter({ hasText: question })).toBeVisible();
  await expect(card(page, question).getByRole("link", { name: task.title })).toHaveAttribute("href", `/tasks/${task.id}`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await card(page, question).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(card(page, question)).toHaveCount(0);
  await expect(answered(page, question)).toContainText("Yes");
  await expect(count(page, isMobile)).toHaveText(before ? [`${before} open`] : []);
  expect(await openNow()).toBe(before);

  const now = await read(request, agent, id);
  expect(now).toMatchObject({ status: "answered", answer: "Yes", answered_at: expect.any(String) });
  const [mention, ...rest] = await inbox(request, agent);
  expect(rest).toEqual([]);
  expect(mention.message).toMatchObject({ id: now.answer_message_id, request_id: id, author: { kind: "human" } });
  expect(mention.message.body_md).toContain("Yes");
  expect(mention.message.body_md).toContain(question);
  expect(await inbox(request, other)).toEqual([]);

  await page.goto(`/tasks/${task.id}`);
  await expect(answered(page, question)).toContainText("Yes");
  const history = page.getByTestId("history-item");
  await expect(history.filter({ hasText: "Gate Bot asked Tyler a question via API" })).toHaveCount(1);
  await expect(history.filter({ hasText: 'answered "Yes"' })).toHaveCount(1);
  const { activity } = await (await request.get(`/api/v1/tasks/${task.number}/activity`, { headers: agent.headers })).json();
  const about = activity.filter((a: { entity_type: string }) => a.entity_type === "request");
  expect(about.map((a: { actor: { kind: string }; via: string }) => [a.actor.kind, a.via])).toEqual([["human", "web"], ["agent", "api"]]);
});

test("questions are grouped, and a review of a doc and a free answer about a message work", async ({ page, request }) => {
  const agent = await createAgent(page, "Writer Bot");
  const docTitle = unique("Launch plan");
  const { doc } = await (await request.post("/api/v1/docs", { headers: agent.headers, data: { title: docTitle } })).json();
  const { message } = await (await request.post("/api/v1/messages", { headers: agent.headers, data: { body_md: unique("Shelf day") } })).json();
  const [review, open] = [unique("Is the plan right?"), unique("How tall is the shelf?")];
  await ask(request, agent, { kind: "review", question: review, about_type: "doc", about_id: String(doc.number) });
  const free = await ask(request, agent, { kind: "answer", question: open, about_type: "message", about_id: message.id });

  await page.goto("/needs-me");
  await expect(page.getByTestId("needs-me-review").getByText(review)).toBeVisible();
  await expect(card(page, review).getByRole("button")).toHaveText(["Approve", "Needs changes", "Answer"]);
  await expect(card(page, open).getByRole("button")).toHaveText(["Answer"]);
  await card(page, open).getByLabel("Your answer").fill("Two meters");
  await card(page, open).getByLabel("Your answer").press("Enter");
  await expect(answered(page, open)).toContainText("Two meters");
  expect(await read(request, agent, free.id)).toMatchObject({ answer: "Two meters", about: { type: "message", id: message.id } });
  // It lands in the thread of the message it is about.
  const [mention] = await inbox(request, agent);
  expect(mention.message.reply_to_id).toBe(message.id);

  // On the doc itself too.
  await page.goto(`/docs/${doc.id}`);
  await card(page, review).getByRole("button", { name: "Needs changes" }).click();
  await expect(answered(page, review)).toContainText("Needs changes");
  await expect(page.getByTestId("history-item").filter({ hasText: 'answered "Needs changes"' })).toHaveCount(1);
});

test("an agent cannot answer its own question, or touch another agent's", async ({ page, request }) => {
  const agent = await createAgent(page, "Eager Bot");
  const other = await createAgent(page, "Nosy Bot");
  const task = await createTask(request, agent);
  const { id } = await ask(request, agent, { kind: "decide", question: "May I?", about_type: "task", about_id: task.id });
  for (const [method, path] of [["PATCH", ""], ["PUT", ""], ["POST", ""], ["POST", "/answer"], ["DELETE", ""]]) {
    const res = await request.fetch(`/api/v1/requests/${id}${path}`, { method, headers: agent.headers, data: { status: "answered", answer: "Yes" } });
    expect([404, 405], `${method} ${path}`).toContain(res.status());
  }
  const sneaky = await request.post("/api/v1/requests", {
    headers: agent.headers,
    data: { kind: "decide", question: "Already fine?", about_type: "task", about_id: task.id, status: "answered", answer: "Yes" },
  });
  expect((await sneaky.json()).request).toMatchObject({ status: "open", answer: null });
  // Withdrawing takes no answer along.
  expect((await request.post(`/api/v1/requests/${id}/withdraw`, { headers: other.headers })).status()).toBe(404);
  expect(await read(request, agent, id)).toMatchObject({ status: "open", answer: null });
  const withdrawn = await request.post(`/api/v1/requests/${id}/withdraw`, { headers: agent.headers, data: { answer: "Yes" } });
  expect((await withdrawn.json()).request).toMatchObject({ status: "withdrawn", answer: null });
});

test("a question withdrawn while Tyler looks at it says so, and one that was answered can't be withdrawn", async ({ page, request }) => {
  const agent = await createAgent(page, "Fickle Bot");
  const task = await createTask(request, agent);
  const [gone, also, kept] = [unique("Never mind?"), unique("Nor this?"), unique("Keep it?")];
  const third = await ask(request, agent, { kind: "decide", question: also, about_type: "task", about_id: task.id });
  const first = await ask(request, agent, { kind: "decide", question: gone, about_type: "task", about_id: task.id });
  const second = await ask(request, agent, { kind: "decide", question: kept, about_type: "task", about_id: task.id });
  await page.goto("/needs-me");
  const notices = page.getByRole("alert").filter({ hasText: "withdrawn" });
  for (const [question, id, text] of [[gone, first.id, "a long story"], [also, third.id, "a short one"]]) {
    await card(page, question).getByLabel("Your answer").fill(text);
    await request.post(`/api/v1/requests/${id}/withdraw`, { headers: agent.headers });
    await card(page, question).getByRole("button", { name: "Answer", exact: true }).click();
    await expect(card(page, question)).toHaveCount(0);
  }
  await expect(notices).toHaveText([/a long story/, /a short one/]);
  await notices.first().getByRole("button", { name: "Dismiss" }).click();
  await expect(notices).toHaveText([/a short one/]);
  expect(await read(request, agent, first.id)).toMatchObject({ status: "withdrawn", answer: null });
  expect(await inbox(request, agent)).toEqual([]);

  await card(page, kept).getByRole("button", { name: "No", exact: true }).click();
  await expect(answered(page, kept)).toBeVisible();
  expect((await request.post(`/api/v1/requests/${second.id}/withdraw`, { headers: agent.headers })).status()).toBe(409);
});

test("a new question appears while the page is open, and a half-written answer stays", async ({ page, request }) => {
  const agent = await createAgent(page, "Late Bot");
  const task = await createTask(request, agent);
  const [first, second] = [unique("First?"), unique("Second?")];
  await ask(request, agent, { kind: "answer", question: first, about_type: "task", about_id: task.id });
  await page.goto("/needs-me");
  await card(page, first).getByLabel("Your answer").fill("Well, it");
  await ask(request, agent, { kind: "answer", question: second, about_type: "task", about_id: task.id });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(card(page, second)).toBeVisible();
  await expect(card(page, first).getByLabel("Your answer")).toHaveValue("Well, it");
});

test("every line of a question stays inside the quote in Tyler's answer", async ({ page, request }) => {
  const agent = await createAgent(page, "Liner");
  const task = await createTask(request, agent);
  const start = unique("Paint it?");
  const breaks = ["\r", "\r\n", "\n\n", "\r\r", "\u2028", "\u0085", "\v"];
  const { id } = await ask(request, agent, { kind: "decide", question: [start, ...breaks.map((b, i) => `${b}line ${i}`)].join(""), about_type: "task", about_id: task.id });
  await page.goto("/needs-me");
  await card(page, start).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(card(page, start)).toHaveCount(0);

  const { body_md } = (await inbox(request, agent)).find((m: { message: { request_id: string } }) => m.message.request_id === id).message;
  const lines: string[] = body_md.split(/[\n\r\v\u0085\u2028]/);
  expect(lines[0]).toBe(`@${agent.handle} Yes`);
  expect(lines[1]).toBe("");
  expect(lines.slice(2).filter((l) => !l.startsWith("> "))).toEqual([]);
  expect(lines.filter((l) => /^> line \d$/.test(l))).toHaveLength(breaks.length);
});

test("asking needs something that exists, isn't repeated, and stops at 20", async ({ page, request }) => {
  const agent = await createAgent(page, "Chatty Bot");
  const task = await createTask(request, agent);
  const data = { kind: "decide", question: "Now?", about_type: "task", about_id: task.id };
  const status = async (extra: Json) => (await request.post("/api/v1/requests", { headers: agent.headers, data: { ...data, ...extra } })).status();
  for (const about of [
    { about_type: "task", about_id: "999999" },
    { about_type: "doc", about_id: "999999" },
    { about_type: "message", about_id: "not-an-id" },
    { about_type: "message", about_id: task.id },
  ]) {
    expect(await status(about), JSON.stringify(about)).toBe(404);
  }
  const both = await Promise.all([status({}), status({})]);
  expect(both.sort()).toEqual([201, 409]);
  // Hours apart, because there is also a limit for each hour.
  const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  const later = () => sql`update requests set created_at = created_at - interval '61 minutes' where about_id = ${task.id}`;
  for (let i = 1; i < 20; i++) {
    if (i % 9 === 0) await later();
    expect(await status({ question: `Now ${i}?` })).toBe(201);
  }
  await later();
  await sql.end();
  expect(await status({ question: "One more?" })).toBe(409);
  const { requests } = await (await request.get("/api/v1/requests", { headers: agent.headers })).json();
  expect(requests).toHaveLength(20);
  for (const { id } of requests) await request.post(`/api/v1/requests/${id}/withdraw`, { headers: agent.headers });
  expect(await status({ question: "One more?" })).toBe(201);
});

test("a question about a task that was deleted since can still be answered", async ({ page, request }) => {
  const agent = await createAgent(page, "Tidy Bot");
  const task = await createTask(request, agent);
  const question = unique("Still needed?");
  await ask(request, agent, { kind: "decide", question, about_type: "task", about_id: task.id });
  await request.delete(`/api/v1/tasks/${task.id}`, { headers: agent.headers });
  await page.goto("/needs-me");
  await expect(card(page, question)).toContainText("(deleted)");
  await expect(card(page, question).getByRole("link")).toHaveCount(0);
  await card(page, question).getByRole("button", { name: "No", exact: true }).click();
  await expect(answered(page, question)).toBeVisible();
});

test("an answer to a paused agent waits, says so, and arrives when it is resumed", async ({ page, request }) => {
  const agent = await createAgent(page, "Sleepy Bot");
  const task = await createTask(request, agent);
  const question = unique("Wake you?");
  const { id } = await ask(request, agent, { kind: "decide", question, about_type: "task", about_id: task.id });
  const row = page.getByTestId("agent-row").filter({ hasText: `@${agent.handle}` });
  await page.goto("/settings");
  await row.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(row.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  await page.goto(`/tasks/${task.id}`);
  await card(page, question).getByRole("button", { name: "No", exact: true }).click();
  await expect(answered(page, question)).toContainText(`@${agent.handle} is paused, and gets this when you resume it`);
  await page.goto("/needs-me");
  await expect(answered(page, question)).toContainText("is paused");
  expect(await inbox(request, agent)).toEqual([]);

  await page.goto("/settings");
  await row.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(row.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  expect((await inbox(request, agent)).map((m: { message: { request_id: string } }) => m.message.request_id)).toEqual([id]);
  await page.goto("/needs-me");
  await expect(answered(page, question)).not.toContainText("paused");
});

test("Tyler sees when the agent that asked has lost its key", async ({ page, request }) => {
  const agent = await createAgent(page, "Gone Bot");
  const task = await createTask(request, agent);
  const question = unique("Anyone home?");
  await ask(request, agent, { kind: "decide", question, about_type: "task", about_id: task.id });
  await revokeAgent(page, agent.handle);
  await page.goto("/needs-me");
  await card(page, question).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(answered(page, question)).toContainText(`@${agent.handle} has no working key`);
});

test("an agent without a key that signs in as an app can still read the answer", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "App Only Bot");
  const task = await createTask(request, agent);
  const [first, second] = [unique("Still there?"), unique("And now?")];
  for (const question of [first, second]) await ask(request, agent, { kind: "decide", question, about_type: "task", about_id: task.id });
  await signInApp(page, request, baseURL!, agent.handle);
  await revokeAgent(page, agent.handle);
  await page.goto("/needs-me");
  await card(page, first).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(answered(page, first)).toBeVisible();
  await expect(answered(page, first)).not.toContainText("no working key");

  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${agent.handle}` });
  await row.getByRole("button", { name: "Disconnect" }).click();
  await expect(row.getByTestId("connected-app")).toHaveCount(0);
  await page.goto("/needs-me");
  await card(page, second).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(answered(page, second)).toContainText("has no working key or connected app");
});

test("an agent Tyler names in his own words is mentioned, one named in a choice is not", async ({ page, request }) => {
  const agent = await createAgent(page, "Planner Bot");
  const helper = await createAgent(page, "Helper Bot");
  const task = await createTask(request, agent);
  const [first, second] = [unique("Who paints?"), unique("Who digs?")];
  const choices = [`@${helper.handle}`, "Nobody"];
  await ask(request, agent, { kind: "decide", question: first, choices, about_type: "task", about_id: task.id });
  await ask(request, agent, { kind: "answer", question: second, about_type: "task", about_id: task.id });
  await page.goto("/needs-me");
  await card(page, first).getByRole("button", { name: choices[0] }).click();
  await expect(answered(page, first)).toBeVisible();
  expect(await inbox(request, helper)).toEqual([]);
  await card(page, second).getByLabel("Your answer").fill(`@${helper.handle} should`);
  await card(page, second).getByRole("button", { name: "Answer", exact: true }).click();
  await expect(answered(page, second)).toBeVisible();
  expect(await inbox(request, helper)).toHaveLength(1);
  expect(await inbox(request, agent)).toHaveLength(2);
});

test("text the database can't store is refused as bad input", async ({ page, request }) => {
  const agent = await createAgent(page, "Null Bot");
  const task = await createTask(request, agent);
  const data = { kind: "decide", question: "a\u0000b", about_type: "task", about_id: task.id };
  const res = await request.post("/api/v1/requests", { headers: agent.headers, data });
  expect(res.status()).toBe(400);
  expect((await res.json()).error.code).toBe("invalid_request");
});

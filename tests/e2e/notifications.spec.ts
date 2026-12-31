import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB, TEST_PASSWORD } from "../../playwright.config";
import { createAgent, unique } from "./helpers";
import { closePushServices, fakePush, pushService, readVapid } from "./push-service";
import { closeReceivers, receiver } from "./webhook-receiver";

const CRON_KEY = "e2e-cron-key";
const EVENTS = ["request", "reply", "mention", "failed"];
const sql = postgres(TEST_DB, { max: 2, onnotice: () => {} });

type Agent = Awaited<ReturnType<typeof createAgent>>;
type Service = Awaited<ReturnType<typeof pushService>>;

const save = (events: string[], quiet = { on: false, from: "22:00", to: "07:00" }) => {
  const value = JSON.stringify({ events, quiet });
  return sql`insert into server_settings (name, value) values ('notifications', ${value}) on conflict (name) do update set value = excluded.value`;
};
/** Quiet hours that are on now, whatever the time is. */
const quietNow = () => {
  const at = (hours: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(Date.now() + hours * 3600_000);
  return { on: true, from: at(-2), to: at(2) };
};

test.beforeEach(async () => {
  await sql`insert into server_settings (name, value) values ('cron_key', ${CRON_KEY}) on conflict (name) do update set value = excluded.value`;
  await sql`update push_devices set removed_at = now() where removed_at is null`;
  await save(EVENTS);
});
test.afterEach(async () => {
  closePushServices();
  closeReceivers();
});
test.afterAll(async () => {
  await sql`update push_devices set removed_at = now() where removed_at is null`;
  await sql.end();
});

const panel = (page: Page) => page.getByTestId("notifications");
const turnOn = (page: Page) => panel(page).getByRole("button", { name: "Turn on for this device" });

/** A device that is on, without going through the screen. */
async function device(...statuses: number[]) {
  const service = await pushService(...statuses);
  const { endpoint, keys } = service.subscription;
  const [row] = await sql`insert into push_devices (address, keys, label) values (${endpoint}, ${sql.json(keys)}, 'Test phone') returning id`;
  return Object.assign(service, { id: row.id as string });
}

async function call(request: APIRequestContext, agent: Agent, path: string, data: object) {
  const res = await request.post(`/api/v1/${path}`, { headers: agent.headers, data });
  expect(res.status(), await res.text()).toBe(201);
  return res.json();
}
const post = async (request: APIRequestContext, agent: Agent, body_md: string, reply_to_id?: string) =>
  (await call(request, agent, "messages", { body_md, reply_to_id })).message as { id: string };
const newTask = async (request: APIRequestContext, agent: Agent) => (await call(request, agent, "tasks", { title: unique("Fence") })).task as { id: string };
const ask = async (request: APIRequestContext, agent: Agent, taskId: string, question: string) =>
  (await call(request, agent, "requests", { kind: "decide", question, about_type: "task", about_id: taskId })).request as { id: string };

/** Tyler's own message in the feed. */
async function ownerMessage(page: Page, text: string) {
  await page.goto("/feed");
  await page.getByLabel("Message", { exact: true }).fill(`${text} `);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("message").filter({ hasText: text })).toBeVisible();
  const [row] = await sql`select id from messages where body_md like ${`${text}%`}`;
  return row.id as string;
}

const owner = async () => (await sql`select handle from actors where kind = 'human'`)[0].handle as string;
const rows = (subject: string) => sql`select event, status, held, attempts, last_error from push_notifications where subject_id = ${subject}`;
const runCron = async (request: APIRequestContext) => {
  const res = await request.post("/api/cron/webhooks", { headers: { authorization: `Bearer ${CRON_KEY}` } });
  expect(res.status()).toBe(200);
  return (await res.json()).notifications as { sent: number; failed: number };
};
const makeDue = () => sql`update push_notifications set next_attempt_at = now() where status = 'pending'`;
const titles = (service: Service) => service.received.map((r) => r.message.title);

test("a question from an agent reaches the device, encrypted and signed, and leads to its task", async ({ page, request }) => {
  const agent = await createAgent(page, "Gate Bot");
  const phone = await device(201);
  const task = await newTask(request, agent);
  const question = unique("Paint it **red**?");
  await ask(request, agent, task.id, question);
  await expect.poll(() => phone.received.length).toBe(1);
  const [{ headers, message }] = phone.received;
  expect(message).toMatchObject({ title: "Gate Bot asks", body: question.replaceAll("*", ""), path: `/tasks/${task.id}`, badge: expect.any(Number) });
  expect(headers).toMatchObject({ "content-encoding": "aes128gcm", urgency: "high", ttl: "86400", topic: expect.stringMatching(/^[\w-]{1,32}$/) });
  const vapid = readVapid(headers.authorization!);
  expect(vapid.valid).toBe(true);
  expect(vapid.claims).toMatchObject({ aud: phone.origin, sub: expect.stringMatching(/^https:\/\//) });
  expect(vapid.claims.exp * 1000 - Date.now()).toBeLessThan(24 * 3600_000);
});

test("replies and mentions tell him once each, and agents talking to each other don't", async ({ page, request }) => {
  const agent = await createAgent(page, "Chatty Bot");
  const other = await createAgent(page, "Quiet Bot");
  const mine = await ownerMessage(page, unique("How is the fence?"));
  const phone = await device(201);

  await post(request, agent, unique("just thinking"));
  await post(request, agent, `@${other.handle} your turn`);
  const reply = await post(request, agent, `@${await owner()} nearly done`, mine);
  await expect.poll(() => phone.received.length).toBe(1);
  const mention = await post(request, other, `@${await owner()} look at this`);
  await expect.poll(() => phone.received.length).toBe(2);
  expect(phone.received.map((r) => r.message)).toMatchObject([
    { title: "Chatty Bot replied", path: `/feed?message=${reply.id}` },
    { title: "Quiet Bot mentioned you", path: `/feed?message=${mention.id}` },
  ]);
  await ownerMessage(page, unique("Thanks"));
  expect((await runCron(request)).sent).toBe(0);
});

test("only the events he picked are sent", async ({ page, request }) => {
  await save(["mention"]);
  const agent = await createAgent(page, "Picky Bot");
  const phone = await device(201);
  const task = await newTask(request, agent);
  await ask(request, agent, task.id, unique("Really?"));
  await post(request, agent, `@${await owner()} hello`);
  await expect.poll(() => titles(phone)).toEqual(["Picky Bot mentioned you"]);
});

test("a webhook that failed for good tells him which agent could not be reached", async ({ page, request }) => {
  const hook = await receiver(500);
  const agent = await createAgent(page, "Broken Bot");
  await sql`update actors set trigger_mode = 'webhook', webhook_url = ${hook.url}, webhook_secret = 'whsec_dGVzdA==' where handle = ${agent.handle}`;
  const phone = await device(201);
  const id = await ownerMessage(page, `@${agent.handle} are you there?`);
  await expect.poll(() => hook.received.length).toBe(1);
  await expect.poll(async () => (await sql`select last_error from mentions where message_id = ${id}`)[0].last_error).toContain("500");
  expect(phone.received).toHaveLength(0); // it will be tried again
  await sql`update webhook_deliveries set attempts = 5, next_attempt_at = now() where mention_id = (select id from mentions where message_id = ${id})`;
  await runCron(request);
  await expect.poll(() => phone.received.map((r) => r.message)).toMatchObject([{ title: `Could not reach @${agent.handle}`, path: `/feed?message=${id}` }]);
});

test("quiet hours hold everything back, and one notification sums up what still waits", async ({ page, request }) => {
  await save(EVENTS, quietNow());
  const agent = await createAgent(page, "Night Bot");
  const phone = await device(201);
  const task = await newTask(request, agent);
  const first = await ask(request, agent, task.id, unique("First?"));
  const second = await ask(request, agent, task.id, unique("Second?"));
  const withdrawn = await ask(request, agent, task.id, unique("Never mind?"));
  const said = await post(request, agent, `@${await owner()} good night`);
  for (const { id } of [first, second, withdrawn, said]) await expect.poll(() => rows(id)).toMatchObject([{ status: "pending", held: true, attempts: 0 }]);
  const [{ hours }] = await sql`select extract(epoch from next_attempt_at - now()) / 3600 as hours from push_notifications where subject_id = ${first.id}`;
  expect(Number(hours)).toBeGreaterThan(1.9);
  expect(Number(hours)).toBeLessThanOrEqual(2);
  await request.post(`/api/v1/requests/${withdrawn.id}/withdraw`, { headers: agent.headers });

  // Still quiet: looking again early changes nothing.
  await makeDue();
  expect(await runCron(request)).toEqual({ sent: 0, failed: 0 });

  await save(EVENTS);
  await makeDue();
  expect(await runCron(request)).toEqual({ sent: 1, failed: 0 });
  expect(phone.received.map((r) => r.message)).toMatchObject([{ title: "While it was quiet", body: "2 questions for you, 1 message from agents", path: "/" }]);
  expect(await rows(withdrawn.id)).toMatchObject([{ status: "cancelled" }]);
});

test("a message he already read is not sent late", async ({ page, request }) => {
  await save(EVENTS, quietNow());
  const agent = await createAgent(page, "Early Bot");
  const phone = await device(201);
  const said = await post(request, agent, `@${await owner()} are you up?`);
  await expect.poll(() => rows(said.id)).toMatchObject([{ held: true }]);
  await sql`update owner_replies set read_at = now() where message_id = ${said.id}`;
  await save(EVENTS);
  await makeDue();
  await runCron(request);
  expect(phone.received).toHaveLength(0);
  expect(await rows(said.id)).toMatchObject([{ status: "cancelled" }]);
});

test("a failed send is tried again, and stops after the last try", async ({ page, request }) => {
  const agent = await createAgent(page, "Retry Bot");
  const phone = await device(503, 503, 503, 503);
  const said = await post(request, agent, `@${await owner()} hello`);
  await expect.poll(() => rows(said.id)).toMatchObject([{ status: "pending", attempts: 1, last_error: "The push service answered 503" }]);
  expect(await runCron(request)).toEqual({ sent: 0, failed: 0 }); // not due yet
  for (let i = 0; i < 4; i++) {
    await makeDue();
    await runCron(request);
  }
  expect(phone.received).toHaveLength(4);
  expect(await rows(said.id)).toMatchObject([{ status: "failed", attempts: 4 }]);
  await page.goto("/settings");
  await expect(page.getByTestId("push-device")).toContainText("The push service answered 503");
});

test("a device that is gone is turned off, and the others still get theirs", async ({ page, request }) => {
  const agent = await createAgent(page, "Loyal Bot");
  const [gone, kept] = [await device(410), await device(201)];
  const said = await post(request, agent, `@${await owner()} one`);
  await expect.poll(async () => (await rows(said.id)).map((r) => r.status).sort()).toEqual(["failed", "sent"]);
  await post(request, agent, `@${await owner()} two`);
  await expect.poll(() => kept.received.length).toBe(2);
  expect(gone.received).toHaveLength(1);
  await page.goto("/settings");
  await expect(page.getByTestId("push-device")).toHaveCount(1);
});

test("a second try never takes the place of a newer message in the same thread", async ({ page, request }) => {
  const agent = await createAgent(page, "Hasty Bot");
  const mine = await ownerMessage(page, unique("Which file?"));
  const phone = await device(503, 201);
  const first = await post(request, agent, "the old one", mine);
  await expect.poll(() => rows(first.id)).toMatchObject([{ status: "pending", attempts: 1, last_error: "The push service answered 503" }]);
  await post(request, agent, "no, the new one", mine);
  await expect.poll(() => phone.received.length).toBe(2);
  await makeDue();
  expect(await runCron(request)).toEqual({ sent: 0, failed: 0 });
  expect(await rows(first.id)).toMatchObject([{ status: "cancelled" }]);
  expect(phone.received.map((r) => r.message.body)).toEqual(["the old one", "no, the new one"]);
});

test("a very busy night is still one summary with the full count, and saving settings doesn't repeat it", async ({ page, request }) => {
  const agent = await createAgent(page, "Busy Bot");
  const phone = await device(201);
  const task = await newTask(request, agent);
  await sql`
    with asked as (
      insert into requests (kind, question, about_type, about_id, asked_by, updated_by)
      select 'answer', 'Busy ' || n, 'task', ${task.id}, a.id, a.id from generate_series(1, 130) n, actors a where a.handle = ${agent.handle} returning id
    ) insert into push_notifications (device_id, event, subject_id, held) select ${phone.id}, 'request', id, true from asked`;
  await Promise.all([runCron(request), runCron(request)]);
  expect(phone.received.map((r) => r.message.body)).toEqual(["130 questions for you"]);

  // On its way: claimed, but not recorded yet.
  await sql`update push_notifications set status = 'pending', next_attempt_at = now() + interval '1 minute' where device_id = ${phone.id}`;
  await page.goto("/settings");
  await panel(page).getByRole("button", { name: "Save notification settings" }).click();
  await expect(panel(page).locator("form").getByRole("status")).toHaveText("Saved");
  await runCron(request);
  expect(phone.received).toHaveLength(1);
  await sql`update requests set status = 'withdrawn' where question like 'Busy %'`;
});

test("turning quiet hours off sends what waited, also when its first try had failed", async ({ page, request }) => {
  const agent = await createAgent(page, "Patient Bot");
  const phone = await device(503, 201);
  const said = await post(request, agent, `@${await owner()} hello`);
  await expect.poll(() => rows(said.id)).toMatchObject([{ status: "pending", attempts: 1, last_error: "The push service answered 503" }]);
  await save(EVENTS, quietNow());
  await makeDue();
  await runCron(request);
  expect(await rows(said.id)).toMatchObject([{ held: true, attempts: 1 }]);
  await page.goto("/settings");
  await panel(page).getByLabel("Quiet hours").uncheck();
  await panel(page).getByRole("button", { name: "Save notification settings" }).click();
  await expect.poll(() => phone.received.length).toBe(2);
  await expect.poll(() => rows(said.id)).toMatchObject([{ status: "sent" }]);
});

test("two jobs at the same moment send each notification once", async ({ page, request }) => {
  await save(EVENTS, quietNow());
  const agent = await createAgent(page, "Twin Bot");
  const phone = await device(201);
  const said = await post(request, agent, `@${await owner()} hello`);
  await expect.poll(() => rows(said.id)).toMatchObject([{ held: true }]);
  await save(EVENTS);
  await makeDue();
  await Promise.all([runCron(request), runCron(request), runCron(request)]);
  expect(phone.received).toHaveLength(1);
});

test("Tyler turns a device on, sends a test at night, and turns it off", async ({ page, request }) => {
  await save(EVENTS, quietNow());
  const agent = await createAgent(page, "Setup Bot");
  const service = await pushService(201);
  await fakePush(page, service.subscription);
  await page.goto("/settings");
  await turnOn(page).click();
  await expect(panel(page).getByRole("status")).toContainText("On.");
  const row = page.getByTestId("push-device");
  await expect(row).toContainText("(this device)");

  await panel(page).getByRole("button", { name: "Send a test notification" }).click();
  await expect(panel(page).getByRole("status")).toContainText("Sent.");
  expect(titles(service)).toEqual(["Orchestra"]);
  // The browser was given the same key that signs what is sent to it.
  const key = await page.evaluate(() => localStorage.getItem("test-push"));
  expect(readVapid(service.received[0].headers.authorization!).key).toBe(key);

  await page.reload();
  await expect(row).toContainText("(this device)");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await panel(page).getByRole("button", { name: "Turn off for this device" }).click();
  await expect(turnOn(page)).toBeVisible();
  await expect(row).toHaveCount(0);
  await save(EVENTS);
  await post(request, agent, `@${await owner()} anyone?`);
  await runCron(request);
  expect(service.received).toHaveLength(1);
});

test("turning on after a refusal says how to allow it", async ({ page }) => {
  await fakePush(page, (await pushService(201)).subscription, "denied");
  await page.goto("/settings");
  await turnOn(page).click();
  await expect(panel(page)).toContainText("are blocked on this device");
  await expect(page.getByTestId("push-device")).toHaveCount(0);
});

test("a browser without push says so instead of offering a button", async ({ page, isMobile }) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, "PushManager"));
  await page.goto("/settings");
  await expect(panel(page)).toContainText(isMobile ? "tap Share, then Add to Home Screen" : "can't show notifications");
  await expect(turnOn(page)).toHaveCount(0);
});

test("the choices and quiet hours are saved", async ({ page }) => {
  await page.goto("/settings");
  const form = panel(page).locator("form");
  await form.getByLabel("An agent mentions me").uncheck();
  await form.getByLabel("Quiet hours").check();
  await form.getByLabel("From").fill("21:30");
  await form.getByLabel("To", { exact: true }).fill("21:30");
  await form.getByRole("button", { name: "Save notification settings" }).click();
  await expect(form.getByRole("status")).toContainText("different times");
  await form.getByLabel("To", { exact: true }).fill("06:45");
  await form.getByRole("button", { name: "Save notification settings" }).click();
  await expect(form.getByRole("status")).toHaveText("Saved");
  await page.reload();
  await expect(form.getByLabel("An agent mentions me")).not.toBeChecked();
  await expect(form.getByLabel("An agent asks me something")).toBeChecked();
  await expect(form.getByLabel("From")).toHaveValue("21:30");
  await expect(form.getByLabel("To", { exact: true })).toHaveValue("06:45");
});

test("signing out turns notifications off on that device", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const service = await pushService(201);
  await fakePush(page, service.subscription);
  await page.goto("/login?next=/settings");
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await sql`select 1 from push_devices where address = ${service.subscription.endpoint} and removed_at is null`).toHaveLength(0);
  await context.close();
});

test("signing out stops them on that device even when the server can't be told", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await fakePush(page, (await pushService(201)).subscription);
  await page.goto("/login?next=/settings");
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  // Not with page.route: Safari's engine sends requests past it once the service worker is on.
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (...request) => {
      if (request[1]?.method !== "POST") return real(...request);
      window.fetch = real;
      sessionStorage.setItem("refused", "yes");
      throw new TypeError("offline");
    };
  });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await page.evaluate(() => sessionStorage.getItem("refused"))).toBe("yes");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("test-push"))).toBeNull();
  await context.close();
});

test("offline, signing out or turning off says so, and nothing changes", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await fakePush(page, (await pushService(201)).subscription);
  await page.goto("/login?next=/settings");
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  await context.setOffline(true);
  await panel(page).getByRole("button", { name: "Turn off for this device" }).click();
  await expect(panel(page).locator("> [role=status]")).toContainText("You're offline, so that wasn't saved.");
  for (const name of ["Sign out", "Sign out everywhere"]) {
    await page.getByRole("button", { name, exact: true }).click();
    const notice = page.getByRole("alert").filter({ hasText: "You're offline, so that wasn't saved." });
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Dismiss" }).click();
  }
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByTestId("push-device")).toContainText("(this device)");
  await context.close();
});

test("when Orchestra can't be reached, signing out or turning off changes nothing, and works on the next try", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const service = await pushService(201);
  await fakePush(page, service.subscription);
  await page.goto("/login?next=/settings");
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  // The device still thinks it is online. Not with page.route, for the reason above.
  const reachable = (yes: boolean) =>
    page.evaluate((ok) => {
      const w = window as typeof window & { realFetch?: typeof fetch };
      const real = (w.realFetch ??= window.fetch);
      window.fetch = ok ? real : (...request) => (request[1]?.method === "POST" ? Promise.reject(new TypeError("unreachable")) : real(...request));
    }, yes);
  await reachable(false);
  const off = panel(page).getByRole("button", { name: "Turn off for this device" });
  await off.click();
  await expect(panel(page).locator("> [role=status]")).toContainText("Orchestra couldn't be reached");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Orchestra couldn't be reached" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("test-push"))).not.toBeNull();

  await reachable(true);
  await off.click();
  await expect(page.getByTestId("push-device")).toHaveCount(0);
  expect(await sql`select 1 from push_devices where address = ${service.subscription.endpoint} and removed_at is null`).toHaveLength(0);
  expect(await page.evaluate(() => localStorage.getItem("test-push"))).toBeNull();
  await context.close();
});

const onNow = async () => (await sql`select address, label from push_devices where removed_at is null`).map((d) => ({ ...d }));
/** Opens a page and waits until it has looked at whether notifications still work. */
async function openAndCheck(page: Page, path = "/") {
  const looked = page.waitForResponse((r) => r.url().endsWith("/push/state"));
  await page.goto(path);
  await looked;
}
const stopped = (page: Page) => page.getByTestId("notifications-stopped");

test("a device whose address died is on again after opening the app, without a word", async ({ page, request }) => {
  const agent = await createAgent(page, "Steady Bot");
  const [old, renewed] = [await pushService(410), await pushService(201)];
  await fakePush(page, old.subscription, "granted", renewed.subscription);
  await page.goto("/settings");
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  const [{ label }] = await onNow();
  await post(request, agent, `@${await owner()} one`);
  await expect.poll(onNow).toEqual([]);

  await page.goto("/");
  await expect.poll(onNow).toEqual([{ address: renewed.subscription.endpoint, label }]);
  await expect(stopped(page)).toHaveCount(0);
  await post(request, agent, `@${await owner()} two`);
  await expect.poll(() => renewed.received.map((r) => r.message.body)).toEqual([expect.stringContaining("two")]);
  expect(old.received).toHaveLength(1);
  await openAndCheck(page, "/settings");
  await expect(page.getByTestId("push-device")).toContainText("(this device)");
  expect(await onNow()).toHaveLength(1);
});

test("a browser that dropped its address gets a new one, also when the service worker had changed it before", async ({ page }) => {
  const [old, renewed] = [await pushService(201), await pushService(201)];
  await fakePush(page, old.subscription, "granted", renewed.subscription);
  await page.goto("/settings");
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  const moved = { was: old.subscription.endpoint, address: `${old.origin}/moved`, keys: old.subscription.keys };
  expect(await (await page.request.post("/push/renew", { data: moved })).json()).toEqual({ on: true });
  await page.evaluate(() => localStorage.removeItem("test-push"));
  await page.goto("/");
  await expect.poll(async () => (await onNow()).map((d) => d.address)).toEqual([renewed.subscription.endpoint]);
  await expect(stopped(page)).toHaveCount(0);
});

test("an answer from an old address doesn't turn off the new one", async ({ page, request }) => {
  const agent = await createAgent(page, "Slow Bot");
  const phone = await device(410);
  phone.beforeAnswer = async () => void (await sql`update push_devices set address = ${`${phone.origin}/new`} where id = ${phone.id}`);
  const said = await post(request, agent, `@${await owner()} hello`);
  await expect.poll(() => rows(said.id)).toMatchObject([{ status: "failed" }]);
  expect(await onNow()).toHaveLength(1);
});

test("signing out never waits for a check that is stuck", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await fakePush(page, (await pushService(201)).subscription);
  await page.goto("/login?next=/settings");
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  await page.evaluate(() => new Promise<void>((held) => void navigator.locks.request("push", () => (held(), new Promise(() => {}))).catch(() => {})));
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await onNow()).toEqual([]);
  await context.close();
});

const dropAll = (page: Page) => page.evaluate(() => ["test-push", "test-push-permission"].forEach((key) => localStorage.removeItem(key)));

test("a slow check that ends after signing out doesn't bring notifications back", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await fakePush(page, (await pushService(201)).subscription);
  await page.goto("/login?next=/settings");
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  // On the next open, the check's answer waits until it is let go, and the first server action never arrives.
  await page.addInitScript(() => {
    const w = window as typeof window & { letGo?: () => void; checked?: boolean };
    const real = window.fetch;
    let refused = false;
    window.fetch = async (...request) => {
      if (String(request[0]).endsWith("/push/state")) {
        const answer = await real(...request);
        await new Promise<void>((go) => (w.letGo = go));
        setTimeout(() => (w.checked = true), 200);
        return answer;
      }
      if (request[1]?.method !== "POST" || refused) return real(...request);
      refused = true;
      throw new TypeError("offline");
    };
  });
  await page.goto("/settings");
  const waiting = () => page.evaluate(() => typeof (window as { letGo?: unknown }).letGo);
  await expect.poll(waiting).toBe("function");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.evaluate(() => (window as { letGo?: () => void }).letGo?.());
  await page.waitForFunction(() => (window as { checked?: boolean }).checked);
  expect(await page.evaluate(() => localStorage.getItem("push-device"))).toBeNull();
  await context.close();
});

test("a browser that dropped its address and the permission shows one line, and a tap turns it on again", async ({ page }) => {
  const [old, renewed] = [await pushService(201), await pushService(201)];
  await fakePush(page, old.subscription, "granted", renewed.subscription);
  await page.goto("/settings");
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  await dropAll(page);
  await page.goto("/");
  await expect(stopped(page)).toContainText("Notifications stopped on this device.");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await stopped(page).getByRole("button", { name: "Turn on again" }).click();
  await expect(stopped(page)).toHaveCount(0);
  expect(await onNow()).toEqual([{ address: renewed.subscription.endpoint, label: expect.any(String) }]);

  // Turned off on another device while the line is showing: the tap doesn't pretend that it worked.
  await dropAll(page);
  await page.goto("/");
  await expect(stopped(page)).toBeVisible();
  await sql`update push_devices set removed_at = now() where removed_at is null`;
  await stopped(page).getByRole("button", { name: "Turn on again" }).click();
  await expect(stopped(page)).toContainText("look in Settings");
  expect(await onNow()).toEqual([]);
  await sql`update push_devices set removed_at = null where address = ${renewed.subscription.endpoint}`;
  await page.evaluate((id) => localStorage.setItem("push-device", id), (await sql`select id from push_devices where removed_at is null`)[0].id as string);

  // Or he leaves it off, and isn't asked again.
  await dropAll(page);
  await page.goto("/");
  await stopped(page).getByRole("button", { name: "Leave off" }).click();
  await expect(stopped(page)).toHaveCount(0);
  await expect.poll(onNow).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("push-device"))).toBeNull();
});

test("leaving it off wins from a turning on that is still running", async ({ page }) => {
  const [old, renewed] = [await pushService(201), await pushService(201)];
  await fakePush(page, old.subscription, "granted", renewed.subscription);
  await page.goto("/settings");
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  await dropAll(page);
  await page.reload();
  await expect(stopped(page)).toBeVisible();
  await page.evaluate(() => localStorage.setItem("test-push-delay", "3500"));
  await turnOn(page).click();
  await stopped(page).getByRole("button", { name: "Leave off" }).click();
  await expect(stopped(page)).toHaveCount(0);
  // Once the browser hands over its address after all, it is given up again.
  await expect.poll(() => page.evaluate(() => localStorage.getItem("test-push-used"))).toBe("2");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("test-push"))).toBeNull();
  expect(await onNow()).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("push-device"))).toBeNull();
});

test("a device that he turned off somewhere else stays off", async ({ page }) => {
  const service = await pushService(201);
  await fakePush(page, service.subscription);
  await page.goto("/settings");
  await turnOn(page).click();
  await expect(page.getByTestId("push-device")).toHaveCount(1);
  await sql`update push_devices set removed_at = now() where address = ${service.subscription.endpoint}`;
  await openAndCheck(page);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("push-device"))).toBeNull();
  await expect(stopped(page)).toHaveCount(0);
  expect(await onNow()).toEqual([]);
  // The service worker asks the same way, and gets the same answer.
  const { keys } = service.subscription;
  const renewal = { was: service.subscription.endpoint, address: `${service.origin}/new`, keys };
  expect(await (await page.request.post("/push/renew", { data: renewal })).json()).toEqual({ on: false });
  expect(await onNow()).toEqual([]);
});

test("an agent can ask 10 questions an hour, and the next one buzzes nobody", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Needy Bot");
  const phone = await device(201);
  const task = await newTask(request, agent);
  const tryAsk = (question: string) =>
    request.post("/api/v1/requests", { headers: agent.headers, data: { kind: "decide", question, about_type: "task", about_id: task.id } });
  const queued = async () => (await sql`select 1 from push_notifications where device_id = ${phone.id}`).length;

  const burst = await Promise.all(Array.from({ length: 14 }, (_, i) => tryAsk(`Loop ${i}?`)));
  const asked = burst.filter((r) => r.status() === 201);
  expect(asked).toHaveLength(10);
  expect(burst.filter((r) => r.status() === 429)).toHaveLength(4);
  // Taking them back doesn't make room.
  for (const res of asked) {
    expect((await request.post(`/api/v1/requests/${(await res.json()).request.id}/withdraw`, { headers: agent.headers })).status()).toBe(200);
  }
  const refused = await tryAsk("Once more?");
  expect(refused.status()).toBe(429);
  expect((await refused.json()).error).toEqual({
    code: "rate_limited",
    message: expect.stringMatching(/^You can ask 10 questions an hour and have used them all\. Try again in (59|60) minutes\.$/),
  });
  expect(Number(refused.headers()["retry-after"])).toBeGreaterThan(3500);
  expect(await queued()).toBe(10);

  const client = new Client({ name: "orchestra-e2e", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), { requestInit: { headers: agent.headers } }));
  const overMcp = await client.callTool({ name: "ask_owner", arguments: { kind: "decide", question: "Over MCP?", about_type: "task", about_id: task.id } });
  await client.close();
  expect(overMcp).toMatchObject({ isError: true, structuredContent: { error: { code: "rate_limited" } } });

  // There is room again once a question is an hour old.
  await sql`update requests set created_at = created_at - interval '61 minutes' where id = ${(await asked[0].json()).request.id}`;
  expect((await tryAsk("Room for one?")).status()).toBe(201);
  expect((await tryAsk("And no more?")).status()).toBe(429);
});

test("what a paused agent asks and writes waits in the app without a notification", async ({ page, request }) => {
  const agent = await createAgent(page, "Paused Bot");
  const phone = await device(201);
  const task = await newTask(request, agent);
  await sql`update actors set paused = true where handle = ${agent.handle}`;
  const question = unique("Anyone?");
  const quiet = await ask(request, agent, task.id, question);
  const said = await post(request, agent, `@${await owner()} hello?`);
  for (const { id } of [quiet, said]) await expect.poll(() => rows(id)).toMatchObject([{ status: "cancelled" }]);
  await page.goto("/needs-me");
  await expect(page.getByTestId("request").filter({ hasText: question })).toBeVisible();
  await sql`update actors set paused = false where handle = ${agent.handle}`;
  await ask(request, agent, task.id, unique("And now?"));
  await expect.poll(() => titles(phone)).toEqual(["Paused Bot asks"]);

  // Also when all agents are paused, and when he pauses one after it asked during quiet hours.
  await sql`insert into server_settings (name, value) values ('agents_paused', 'true') on conflict (name) do update set value = excluded.value`;
  try {
    const all = await ask(request, agent, task.id, unique("All quiet?"));
    await expect.poll(() => rows(all.id)).toMatchObject([{ status: "cancelled" }]);
  } finally {
    await sql`update server_settings set value = 'false' where name = 'agents_paused'`;
  }
  await save(EVENTS, quietNow());
  const late = await ask(request, agent, task.id, unique("Awake?"));
  await expect.poll(() => rows(late.id)).toMatchObject([{ held: true }]);
  await sql`update actors set paused = true where handle = ${agent.handle}`;
  await save(EVENTS);
  await makeDue();
  expect(await runCron(request)).toEqual({ sent: 0, failed: 0 });
  expect(await rows(late.id)).toMatchObject([{ status: "cancelled" }]);
  expect(phone.received).toHaveLength(1);
});

test("the service worker is served to a signed-out browser too, and an agent's key opens nothing here", async ({ page, playwright, baseURL }) => {
  const agent = await createAgent(page, "Nosy Bot");
  const outside = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const worker = await outside.get("/sw.js");
  expect(worker.status()).toBe(200);
  expect(worker.headers()["content-type"]).toContain("javascript");
  const { endpoints } = await (await outside.get("/api/v1", { headers: agent.headers })).json();
  expect(JSON.stringify(endpoints)).not.toMatch(/push|notification/i);
  await outside.dispose();
});

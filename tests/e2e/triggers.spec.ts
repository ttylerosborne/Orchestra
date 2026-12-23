import { expect, test, type Page } from "@playwright/test";
import { verifyWebhook, type WebhookHeaders } from "../../src/lib/webhook-signature";
import { createAgent, unique } from "./helpers";
import { closeReceivers, receiver } from "./webhook-receiver";

test.afterEach(closeReceivers);

const rowOf = (page: Page, handle: string) => page.getByTestId("agent-row").filter({ hasText: `@${handle}` });

async function useWebhook(page: Page, handle: string, url: string) {
  const row = rowOf(page, handle);
  await row.getByText("How it gets triggered").click();
  await row.getByRole("radio", { name: "Webhook" }).check();
  await row.getByLabel("Webhook address").fill(url);
  await row.getByRole("button", { name: "Save trigger" }).click();
  await expect(row.getByRole("button", { name: "Send test" })).toBeVisible();
  await expect(row.getByRole("radio", { name: "Webhook" })).toBeChecked();
  return row;
}

async function mentionInFeed(page: Page, handle: string, text: string) {
  await page.goto("/feed");
  await page.getByLabel("Message", { exact: true }).fill(`@${handle} ${text} `);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("message").filter({ hasText: text })).toBeVisible();
}

test("Tyler sets an agent to webhook and sends a test that works, then one that fails", async ({ page }) => {
  const hook = await receiver(200, 500);
  const agent = await createAgent(page, "Hooked");
  const row = await useWebhook(page, agent.handle, hook.url);
  await expect(row.getByTestId("agent-trigger")).toContainText("Webhook · no webhook sent yet");

  await row.getByRole("button", { name: "Send test" }).click();
  await expect(row.getByText(/^It worked: status 200 in \d+ ms$/)).toBeVisible();
  await row.getByRole("button", { name: "Show" }).click();
  const secret = (await row.getByTestId("webhook-secret").textContent())!;
  const [sent] = hook.received;
  expect(verifyWebhook(secret, sent.headers as WebhookHeaders, sent.body)).toBe(true);
  expect(JSON.parse(sent.body)).toMatchObject({ type: "mention.test", data: { message: { mentions: [{ actor: { handle: agent.handle } }] }, tasks: [] } });

  await row.getByRole("button", { name: "Send test" }).click();
  await expect(row.getByText(/^Failed: .*500.*, after \d+ ms$/)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  // A test is not a message.
  await page.goto("/feed");
  await expect(page.getByText(`@${agent.handle} this is a test`)).toHaveCount(0);
});

test("a new secret replaces the old one, and the address is remembered", async ({ page }) => {
  const hook = await receiver(200);
  const agent = await createAgent(page, "Rotated");
  const row = await useWebhook(page, agent.handle, hook.url);
  await row.getByRole("button", { name: "Show" }).click();
  const shown = row.getByTestId("webhook-secret");
  const old = (await shown.textContent())!;
  await row.getByRole("button", { name: "New secret" }).click();
  await row.getByRole("button", { name: "Replace secret" }).click();
  await expect(shown).not.toHaveText(old);
  const fresh = (await shown.textContent())!;

  await row.getByRole("button", { name: "Send test" }).click();
  await expect(row.getByText(/^It worked/)).toBeVisible();
  const [sent] = hook.received;
  expect(verifyWebhook(fresh, sent.headers as WebhookHeaders, sent.body)).toBe(true);
  expect(verifyWebhook(old, sent.headers as WebhookHeaders, sent.body)).toBe(false);

  await row.getByRole("radio", { name: "Poll" }).check();
  await row.getByRole("button", { name: "Save trigger" }).click();
  await expect(row.getByTestId("agent-trigger")).toContainText("Poll");
  await page.reload();
  await row.getByText("How it gets triggered").click();
  await expect(row.getByRole("radio", { name: "Poll" })).toBeChecked();
  await row.getByRole("radio", { name: "Webhook" }).check();
  await expect(row.getByLabel("Webhook address")).toHaveValue(hook.url);
});

test("the test is refused for an agent without a key", async ({ page }) => {
  const hook = await receiver(200);
  const agent = await createAgent(page, "Keyless");
  const row = await useWebhook(page, agent.handle, hook.url);
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  await row.getByRole("button", { name: "Send test" }).click();
  await expect(row.getByText(/no active key, so it gets no webhooks/)).toBeVisible();
  expect(hook.received).toHaveLength(0);
});

test("a lost answer while replacing the secret doesn't leave the old one on screen", async ({ page }) => {
  const hook = await receiver(200);
  const agent = await createAgent(page, "Dropped");
  const row = await useWebhook(page, agent.handle, hook.url);
  await row.getByRole("button", { name: "Show" }).click();
  const shown = row.getByTestId("webhook-secret");
  const old = (await shown.textContent())!;
  await row.getByRole("button", { name: "New secret" }).click();
  await page.route("**/settings", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await row.getByRole("button", { name: "Replace secret" }).click();
  await expect(row.getByText("The secret may have changed")).toBeVisible();
  await expect(shown).toHaveCount(0);
  await page.unroute("**/settings");
  await row.getByRole("button", { name: "Show" }).click();
  await expect(shown).not.toHaveText(old);
});

test("an address that isn't https is refused", async ({ page }) => {
  const agent = await createAgent(page, "Refused");
  const row = rowOf(page, agent.handle);
  await row.getByText("How it gets triggered").click();
  await row.getByRole("radio", { name: "Webhook" }).check();
  await row.getByLabel("Webhook address").fill("http://example.com/hook");
  await row.getByRole("button", { name: "Save trigger" }).click();
  await expect(row.getByRole("status")).toContainText("starts with https://");
  await expect(row.getByTestId("agent-trigger")).toContainText("Manual");
  await expect(row.getByRole("button", { name: "Send test" })).toHaveCount(0);
});

test("Settings shows the last webhook and the last inbox check", async ({ page, request }) => {
  const hook = await receiver(200);
  const agent = await createAgent(page, "Watched");
  await expect(rowOf(page, agent.handle).getByTestId("agent-trigger")).toContainText("never checked its inbox");
  await useWebhook(page, agent.handle, hook.url);
  await mentionInFeed(page, agent.handle, `hello ${agent.handle}`);
  await expect.poll(() => hook.received.length).toBe(1);
  expect((await request.get("/api/v1/inbox", { headers: agent.headers })).status()).toBe(200);
  await expect(async () => {
    await page.goto("/settings");
    await expect(rowOf(page, agent.handle).getByTestId("agent-trigger")).toContainText(/last webhook delivered .+ · last checked its inbox /, { timeout: 1000 });
  }).toPass();
});

test("a paused agent isn't triggered by new mentions, until Tyler resumes it", async ({ page, request }) => {
  const hook = await receiver(200);
  const agent = await createAgent(page, "Resting");
  const row = await useWebhook(page, agent.handle, hook.url);
  await row.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(row.getByTestId("agent-trigger")).toContainText("Paused");
  const inbox = async () => (await request.get("/api/v1/inbox", { headers: agent.headers })).json();
  expect(await inbox()).toMatchObject({ agents_paused: true });

  await mentionInFeed(page, agent.handle, `while ${agent.handle} rests`);
  await expect(page.getByText(`@${agent.handle} held: @${agent.handle} is paused`)).toBeVisible();

  await page.goto("/settings");
  await row.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(row.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  expect(await inbox()).toMatchObject({ agents_paused: false });
  await mentionInFeed(page, agent.handle, `back to work ${agent.handle}`);
  await expect.poll(() => hook.received.map((r) => JSON.parse(r.body).data.message.body_md)).toEqual([expect.stringContaining("back to work")]);
});

test("a feed message links to the docs and tasks it names", async ({ page, request }) => {
  const title = unique("House rules");
  const agent = await createAgent(page, "Writer");
  expect((await request.post("/api/v1/docs", { headers: agent.headers, data: { title } })).status()).toBe(201);
  await page.goto("/feed");
  await page.getByLabel("Message", { exact: true }).fill(`read [[doc:${title}]] and #999999999 `);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.getByTestId("message").filter({ hasText: title });
  await expect(message.getByRole("link")).toHaveCount(1);
  await message.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(/\/docs\//);
});

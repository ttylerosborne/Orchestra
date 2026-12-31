// The screens Tyler sees when an app such as Claude asks to connect. The protocol behind them is in oauth-api.spec.ts.
import { expect, test } from "@playwright/test";
import { TEST_PASSWORD } from "../../playwright.config";
import { approve, callTool, CLAUDE, fakeClaude, signInApp, startSignIn } from "./oauth-helpers";
import { createAgent } from "./helpers";

test("connecting Claude sends you back to it with a code", async ({ page, baseURL }) => {
  const agent = await createAgent(page, "Connect Me");
  const start = startSignIn(baseURL!);
  await page.goto(start.url);
  await expect(page.getByRole("heading", { name: "Connect Claude?" })).toBeVisible();
  await expect(page.getByText("You will be sent back to claude.ai.")).toBeVisible();
  const answer = await approve(page, start.url, agent.handle);
  expect(answer).toEqual({ code: expect.stringMatching(/^oac_/), state: start.state, iss: baseURL });
});

test("saying no sends you back without a code", async ({ page, baseURL }) => {
  await createAgent(page, "Not This Time");
  await fakeClaude(page);
  const start = startSignIn(baseURL!);
  await page.goto(start.url);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.waitForURL("https://claude.ai/**");
  const url = new URL(page.url());
  expect(url.origin + url.pathname).toBe(CLAUDE);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ error: "access_denied", state: start.state, iss: baseURL });
  expect(url.searchParams.has("code")).toBe(false);
});

test("signed out, it asks for the password first and then comes back to the question", async ({ browser, page, baseURL }) => {
  await createAgent(page, "After Password");
  const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const visitor = await ctx.newPage();
  await visitor.goto(startSignIn(baseURL!).url);
  await expect(visitor).toHaveURL(/\/login\?next=/);
  await visitor.getByLabel("Password").fill(TEST_PASSWORD);
  await visitor.getByRole("button", { name: "Sign in" }).click();
  await expect(visitor.getByRole("heading", { name: "Connect Claude?" })).toBeVisible();
  await ctx.close();
});

test("a link that would send you somewhere unknown goes nowhere", async ({ page, baseURL }) => {
  await page.goto(startSignIn(baseURL!, { redirect_uri: "https://evil.example/callback" }).url);
  await expect(page.getByRole("heading", { name: "Can't connect" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect" })).toHaveCount(0);
  expect(page.url()).toContain(`${baseURL}/oauth/authorize`);
});

test("the buttons wait for the page's script, so an early press can't lose the request", async ({ browser, page, baseURL }) => {
  await createAgent(page, "Early Press");
  const ctx = await browser.newContext({ baseURL, storageState: "tests/e2e/.auth/owner.json", javaScriptEnabled: false });
  const early = await ctx.newPage();
  await early.goto(startSignIn(baseURL!).url);
  for (const name of ["Connect", "Cancel"]) await expect(early.getByRole("button", { name })).toBeDisabled();
  await ctx.close();
});

test("offline, Connect says so and works once you are back", async ({ page, context, baseURL }) => {
  const agent = await createAgent(page, "Tunnel");
  const start = startSignIn(baseURL!);
  await page.goto(start.url);
  const option = await page.getByLabel("Work as").locator("option", { hasText: `(@${agent.handle})` }).getAttribute("value");
  await page.getByLabel("Work as").selectOption(option!);
  await fakeClaude(page);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("You're offline, so that wasn't saved.")).toBeVisible();
  await context.setOffline(false);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.waitForURL("https://claude.ai/**");
});

test("Settings shows the connected app, and Disconnect locks it out", async ({ page, request, baseURL }) => {
  const agent = await createAgent(page, "Cut Off");
  const { tokens } = await signInApp(page, request, baseURL!, agent.handle);
  expect((await callTool(request, tokens.access_token, "get_inbox")).status()).toBe(200);

  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${agent.handle}` });
  await expect(row.getByTestId("connected-app")).toContainText("Claude is signed in");
  await expect(row.getByTestId("connected-app")).toContainText("last used");
  await expect(row.getByTestId("connected-app")).toContainText("revoking the key does not disconnect it");
  await row.getByRole("button", { name: "Disconnect" }).click();
  await expect(row.getByTestId("connected-app")).toHaveCount(0);

  expect((await callTool(request, tokens.access_token, "get_inbox")).status()).toBe(401);
  const again = await request.post("/api/oauth/token", { form: { grant_type: "refresh_token", client_id: "claude", refresh_token: tokens.refresh_token } });
  expect(await again.json()).toMatchObject({ error: "invalid_grant" });

  const history = row.getByTestId("key-history");
  await history.getByText("Key and app history").click();
  await expect(history.getByRole("listitem")).toContainText(["Tyler disconnected Claude", "Tyler connected Claude", "Tyler made key"]);
});

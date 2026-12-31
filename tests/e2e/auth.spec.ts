import { expect, test, type BrowserContext } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB, TEST_PASSWORD } from "../../playwright.config";
import { createAgent } from "./helpers";

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("redirects to sign in and keeps the page you wanted", async ({ page }) => {
    await page.goto("/settings");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings/);
  });

  test("rejects a wrong password", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Password").fill("not-it");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That password didn't work.")).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("a forged session cookie does not get in", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "orchestra_session", value: "eyJzdWIiOiJvd25lciJ9.forged", url: baseURL! }]);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });
});

test("signs out", async ({ browser, baseURL }) => {
  // Use a separate context so the shared signed-in state stays valid.
  const ctx = await browser.newContext({ storageState: "tests/e2e/.auth/owner.json", baseURL });
  const page = await ctx.newPage();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await ctx.close();
});

test("signing out everywhere ends the session on another browser, on its next click", async ({ browser, baseURL }) => {
  const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  const opened: BrowserContext[] = [];
  const signIn = async () => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL });
    opened.push(ctx);
    const page = await ctx.newPage();
    await page.goto("/login");
    await page.getByLabel("Password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
    return page;
  };
  try {
    const mac = await signIn();
    const phone = await signIn();
    const agent = await createAgent(mac, "Stays In");
    // A lost phone must not keep showing what agents write.
    const [device] = await sql`
      insert into push_devices (address, keys, label) values (${`https://push.example/${crypto.randomUUID()}`}, '{}', 'Lost phone') returning id`;
    // One whose address died could otherwise turn itself on again.
    const [dead] = await sql`
      insert into push_devices (address, keys, label, removed_at, gone) values (${`https://push.example/${crypto.randomUUID()}`}, '{}', 'Old Mac', now(), true) returning id`;
    const app = await (await mac.request.post("/api/device", { data: { password: TEST_PASSWORD, name: "Lost phone" } })).json();
    const asApp = { headers: { authorization: `Bearer ${app.token}` } };
    expect((await mac.request.get("/api/v1/me", asApp)).status()).toBe(200);
    await mac.goto("/settings");
    await mac.getByRole("button", { name: "Sign out everywhere" }).click();
    await expect(mac).toHaveURL(/\/login/);
    expect((await sql`select removed_at from push_devices where id = ${device.id}`)[0].removed_at).not.toBeNull();
    expect((await sql`select gone from push_devices where id = ${dead.id}`)[0].gone).toBe(false);

    expect((await mac.request.get("/api/v1/me", asApp)).status()).toBe(401);

    // A click inside the app only loads the new page, not the layout around it. Neither may show anything.
    await phone.getByRole("link", { name: "Docs", exact: true }).click();
    await expect(phone).toHaveURL(/\/login\?next=%2Fdocs$/); // and signing in goes on to where you were headed
    await phone.goto("/settings");
    await expect(phone).toHaveURL(/\/login/);
    // The cookie itself still carries a good signature, so this is the stored cut-off at work.
    const data = await phone.request.get("/feed/unread", { maxRedirects: 0 });
    expect(data.status()).toBe(307);

    // Agents are not signed out, and a new sign-in works.
    expect((await mac.request.get("/api/v1/me", { headers: agent.headers })).status()).toBe(200);
    await signIn();
  } finally {
    // The other tests share a session from before this, so take the cut-off away again.
    await sql`delete from server_settings where name = 'sessions_cutoff'`;
    await sql.end();
    for (const ctx of opened) await ctx.close();
  }
});

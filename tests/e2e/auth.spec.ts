import { expect, test } from "@playwright/test";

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
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await ctx.close();
});

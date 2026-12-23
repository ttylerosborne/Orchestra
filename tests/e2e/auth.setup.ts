import { expect, test as setup } from "@playwright/test";
import { TEST_PASSWORD } from "../../playwright.config";

setup("sign in as the owner", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await page.context().storageState({ path: "tests/e2e/.auth/owner.json" });
});

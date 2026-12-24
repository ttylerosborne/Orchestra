import { expect, test } from "@playwright/test";

test("installs as a home-screen app", async ({ page, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons.some((i: { sizes: string }) => i.sizes === "512x512")).toBe(true);
  expect((await request.get("/apple-touch-icon.png")).status()).toBe(200);

  await page.goto("/");
  await expect(page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
});

test("phone layout uses the bottom tab bar", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone only");
  await page.goto("/");
  const tabs = page.getByRole("navigation", { name: "Tabs" });
  await expect(tabs).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  await tabs.getByRole("link", { name: "Lists" }).click();
  await expect(page.getByRole("heading", { name: "Lists" })).toBeVisible();
  await tabs.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Agents & settings" })).toBeVisible();
});

test("text inputs are 16px so iPhone Safari doesn't zoom", async ({ page }) => {
  await page.goto("/lists");
  const size = await page.getByLabel("New list name").evaluate((el) => getComputedStyle(el).fontSize);
  expect(parseFloat(size)).toBeGreaterThanOrEqual(16);
});

test("the tab bar shows which screen is open, and every tab is big enough to tap", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone only");
  await page.goto("/docs");
  const tabs = page.getByRole("navigation", { name: "Tabs" });
  await expect(tabs.getByRole("link", { name: "Docs" })).toHaveAttribute("aria-current", "page");
  await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1);
  for (const name of ["Today", "Feed", "Lists", "Docs", "Search", "Settings"]) {
    const box = await tabs.getByRole("link", { name, exact: true }).boundingBox();
    expect(box!.height, name).toBeGreaterThanOrEqual(44);
    expect(box!.width, name).toBeGreaterThanOrEqual(44);
  }
});

test("the look is the same whether the device is set to light or dark", async ({ page }) => {
  const look = async () => {
    await page.goto("/");
    return page.evaluate(() => ({
      ground: getComputedStyle(document.body).backgroundColor,
      text: getComputedStyle(document.body).color,
      field: getComputedStyle(document.querySelector('input[name="title"]')!).backgroundColor,
    }));
  };
  await page.emulateMedia({ colorScheme: "light" });
  const light = await look();
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await look()).toEqual(light);
  expect(light.field).toBe("rgb(255, 255, 255)");
  expect(light.ground).not.toBe(light.field);
});

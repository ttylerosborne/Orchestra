import { expect, test } from "@playwright/test";

test("installs as a home-screen app", async ({ page, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons.some((i: { sizes: string }) => i.sizes === "512x512")).toBe(true);
  expect((await request.get("/apple-touch-icon.png")).status()).toBe(200);

  await page.goto("/");
  await expect(page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute("content", "yes");
  // Launch screens only show with the old name of that tag.
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  expect(await page.locator('link[rel="apple-touch-startup-image"]').count()).toBeGreaterThan(0);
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
  await tabs.getByRole("link", { name: "Today" }).click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Agents & settings" })).toBeVisible();
});

test("text inputs are 16px so iPhone Safari doesn't zoom", async ({ page }) => {
  await page.goto("/lists");
  const size = await page.getByLabel("New list name").evaluate((el) => getComputedStyle(el).fontSize);
  expect(parseFloat(size)).toBeGreaterThanOrEqual(16);
});

test("the tab bar shows which screen is open, and every tab is big enough to tap", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone only");
  const tabs = page.getByRole("navigation", { name: "Tabs" });
  const names = ["Today", "Needs me", "Feed", "Lists", "Docs", "Search"];
  // Needs me has the longest name, so it leaves the least room for the other tabs.
  for (const path of ["/docs", "/needs-me"]) {
    await page.goto(path);
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1);
    for (const name of names) {
      const box = await tabs.getByRole("link", { name, exact: true }).boundingBox();
      expect(box!.height, `${name} on ${path}`).toBeGreaterThanOrEqual(44);
      expect(box!.width, `${name} on ${path}`).toBeGreaterThanOrEqual(44);
    }
  }
  await expect(tabs.getByRole("link", { name: "Needs me" })).toHaveAttribute("aria-current", "page");
  // Smaller phones drop the open tab's name so that every tab stays wide enough.
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 700 });
    for (const name of names) {
      const box = await tabs.getByRole("link", { name, exact: true }).boundingBox();
      expect(box!.width, `${name} at ${width}px`).toBeGreaterThanOrEqual(44);
    }
  }
});

test("the look is the same whether the device is set to light or dark", async ({ page }) => {
  // The Tasks chip on the search screen still carries dark mode colors, so it
  // changes if dark mode is ever switched back on by accident.
  const look = async () => {
    await page.goto("/search");
    const chip = page.getByRole("group", { name: "Show" }).getByRole("button", { pressed: false }).first();
    await expect(chip).toBeVisible();
    const chipLook = await chip.evaluate((el) => {
      const s = getComputedStyle(el);
      return { text: s.color, edge: s.borderTopColor };
    });
    const body = await page.evaluate(() => {
      const s = getComputedStyle(document.body);
      return { ground: s.backgroundColor, text: s.color };
    });
    return { ...body, chip: chipLook };
  };
  await page.emulateMedia({ colorScheme: "light" });
  const light = await look();
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await look()).toEqual(light);
  expect(light.ground).toBe("rgb(237, 230, 255)");
});

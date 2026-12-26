import { expect, test, type Page } from "@playwright/test";

const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const JAM = "rgb(237, 230, 255)";
const NIGHT = "rgb(19, 14, 36)";

test.afterEach(async ({ page }) => {
  // Other tests expect the Jam colors, so leave them on.
  await page.context().clearCookies({ name: "orchestra_colors" });
});

test("pick a color set in Settings, and it stays after a reload and on other screens", async ({ page }) => {
  await page.goto("/settings");
  const picker = page.getByRole("radiogroup", { name: "Colors" });
  await expect(picker.getByRole("radio")).toHaveCount(4);
  await expect(picker.getByRole("radio", { name: "Jam" })).toBeChecked();
  expect(await ground(page)).toBe(JAM);

  await picker.getByRole("radio", { name: "Lagoon" }).click();
  await expect(picker.getByRole("radio", { name: "Lagoon" })).toBeChecked();
  await expect(picker.getByRole("radio", { name: "Jam" })).not.toBeChecked();
  const lagoon = await ground(page);
  expect(lagoon).not.toBe(JAM);

  await page.reload();
  await expect(page.getByRole("radiogroup", { name: "Colors" }).getByRole("radio", { name: "Lagoon" })).toBeChecked();
  expect(await ground(page)).toBe(lagoon);

  await page.goto("/");
  expect(await ground(page)).toBe(lagoon);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#d9f3ec");
});

test("Night turns the page dark and keeps text light", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("radiogroup", { name: "Colors" }).getByRole("radio", { name: "Night" }).click();
  expect(await ground(page)).toBe(NIGHT);
  await page.goto("/");
  const look = await page.evaluate(() => {
    const field = getComputedStyle(document.querySelector('input[name="title"]')!);
    return { ground: getComputedStyle(document.body).backgroundColor, text: getComputedStyle(document.body).color, field: field.backgroundColor, typed: field.color };
  });
  expect(look.ground).toBe(NIGHT);
  expect(look.text).toBe("rgb(243, 238, 255)");
  expect(look.field).toBe("rgb(34, 26, 58)");
  expect(look.typed).toBe("rgb(243, 238, 255)");
});

test("a choice the app doesn't know falls back to Jam", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "orchestra_colors", value: "no-such-set", url: baseURL! }]);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-colors", "jam");
  expect(await ground(page)).toBe(JAM);
});

test("the server sends the choice back as a year-long cookie, so Safari keeps it past a week", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "orchestra_colors", value: "sorbet", url: baseURL! }]);
  const response = await page.goto("/");
  const sent = (await response!.headersArray()).filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value);
  const colors = sent.find((c) => c.startsWith("orchestra_colors=sorbet"));
  expect(colors).toBeTruthy();
  expect(colors).toMatch(/Max-Age=31536000/i);
  expect(colors).toMatch(/SameSite=lax/i);

  // An unknown value is never sent back.
  await page.context().addCookies([{ name: "orchestra_colors", value: "no-such-set", url: baseURL! }]);
  const again = await page.goto("/");
  expect((await again!.headersArray()).some((h) => h.name.toLowerCase() === "set-cookie" && h.value.startsWith("orchestra_colors="))).toBe(false);
});

test("the picker works from the keyboard like a radio group", async ({ page, isMobile }) => {
  test.skip(isMobile, "keyboard only");
  await page.goto("/settings");
  const picker = page.getByRole("radiogroup", { name: "Colors" });
  await picker.getByRole("radio", { name: "Jam", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(picker.getByRole("radio", { name: "Lagoon", exact: true })).toBeChecked();
  await expect(picker.getByRole("radio", { name: "Lagoon", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(picker.getByRole("radio", { name: "Night", exact: true })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-colors", "night");
});

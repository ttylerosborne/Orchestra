import { expect, test } from "@playwright/test";
import { createAgent } from "./helpers";

test("Tyler changes an agent's hourly limits", async ({ page }) => {
  const agent = await createAgent(page, "Limited");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${agent.handle}` });
  await expect(row.getByLabel("Posts per hour")).toHaveValue("60");
  await expect(row.getByLabel("Triggers per hour")).toHaveValue("30");

  await row.getByLabel("Posts per hour").fill("12");
  await row.getByLabel("Triggers per hour").fill("7");
  await row.getByRole("button", { name: "Save limits" }).click();
  await expect(row.getByRole("status")).toHaveText("Saved");
  await expect(row.getByLabel("Posts per hour")).toHaveValue("12");
  await page.reload();
  await expect(row.getByLabel("Posts per hour")).toHaveValue("12");
  await expect(row.getByLabel("Triggers per hour")).toHaveValue("7");

  // The browser stops a number that is out of range, so nothing is saved.
  await row.getByLabel("Posts per hour").fill("0");
  await row.getByRole("button", { name: "Save limits" }).click();
  await page.reload();
  await expect(row.getByLabel("Posts per hour")).toHaveValue("12");
});

test.describe("pausing", () => {
  // Also after a failure, so the pause can't hold up the retry or the tests that follow.
  test.afterEach(async ({ page }) => {
    await page.goto("/settings");
    const resume = page.getByRole("button", { name: "Resume agents" });
    if (await resume.isVisible()) await resume.click();
    await expect(page.getByRole("button", { name: "Pause all agents" })).toBeVisible();
  });

  test("Tyler pauses all agents, the feed says why a mention was held, and he resumes them", async ({ page }) => {
    const agent = await createAgent(page, "Paused");
    await page.getByRole("button", { name: "Pause all agents" }).click();
    await expect(page.getByText("All agents are paused")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await page.goto("/feed");
    await page.getByLabel("Message", { exact: true }).fill(`@${agent.handle} are you there? `);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText(`@${agent.handle} held: all agents are paused`)).toBeVisible();

    await page.goto("/settings");
    await page.getByRole("button", { name: "Resume agents" }).click();
    await expect(page.getByRole("button", { name: "Pause all agents" })).toBeVisible();
  });
});

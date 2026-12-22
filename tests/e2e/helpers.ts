import { expect, type Page } from "@playwright/test";

let counter = 0;
export function unique(prefix: string) {
  counter += 1;
  return `${prefix} ${Date.now().toString(36)}${counter}`;
}

export async function createList(page: Page, name: string) {
  await page.goto("/lists");
  await page.getByLabel("New list name").fill(name);
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page).toHaveURL(/\/lists\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("List name")).toHaveValue(name);
  return page.url().split("/lists/")[1];
}

export async function addTask(page: Page, title: string) {
  await page.getByLabel("New task title").fill(title);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
}

export async function openTask(page: Page, title: string) {
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(title);
}

/** YYYY-MM-DD in the app's default zone (America/New_York), offset by days. */
export function nyDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
}

/** Adds an agent in Settings and returns its handle and the headers for its API key. */
export async function createAgent(page: Page, name: string) {
  counter += 1;
  const handle = `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}${Date.now().toString(36)}${counter}`;
  await page.goto("/settings");
  await page.getByLabel("Agent name").fill(name);
  await page.getByLabel("Agent handle").fill(handle);
  await page.getByRole("button", { name: "Add agent" }).click();
  const key = page.getByTestId("new-api-key");
  await expect(key).toContainText(`orc_${handle}_`);
  return { handle, headers: { authorization: `Bearer ${(await key.textContent())!.trim()}` } };
}

/** Revokes an agent's key in Settings. */
export async function revokeAgent(page: Page, handle: string) {
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
}

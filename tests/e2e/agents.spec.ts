import { expect, test } from "@playwright/test";
import { createList, unique } from "./helpers";

test("an agent gets a key, works through the API, and its changes show under its name", async ({ page, request }) => {
  const listName = unique("Agent work");
  const listId = await createList(page, listName);

  const handle = `bot${Date.now().toString(36)}`;
  await page.goto("/settings");
  await page.getByLabel("Agent name").fill("Test Bot");
  await page.getByLabel("Agent handle").fill(handle);
  await page.getByRole("button", { name: "Add agent" }).click();
  const key = (await page.getByTestId("new-api-key").textContent())!.trim();
  expect(key).toMatch(new RegExp(`^orc_${handle}_`));
  const headers = { authorization: `Bearer ${key}` };

  const me = await request.get("/api/v1/me", { headers });
  expect(me.status()).toBe(200);
  expect((await me.json()).actor.handle).toBe(handle);

  const created = await request.post("/api/v1/tasks", {
    headers,
    data: { title: "Draft the weekly summary", list_id: listId, priority: "urgent", notes_md: "From the bot" },
  });
  expect(created.status()).toBe(201);
  const { task } = await created.json();
  expect(task.created_by).not.toBeNull();

  const sub = await request.post("/api/v1/tasks", { headers, data: { title: "Collect numbers", parent_id: task.id } });
  expect(sub.status()).toBe(201);
  expect((await sub.json()).task.list_id).toBe(listId);

  const patched = await request.patch(`/api/v1/tasks/${task.number}`, { headers, data: { status: "waiting" } });
  expect(patched.status()).toBe(200);
  expect((await patched.json()).task.status).toBe("waiting");

  const commented = await request.post(`/api/v1/tasks/${task.id}/comments`, { headers, data: { body_md: "Waiting on **Tyler**" } });
  expect(commented.status()).toBe(201);

  const listed = await request.get(`/api/v1/tasks?list_id=${listId}&status=waiting&top_level=true`, { headers });
  expect((await listed.json()).tasks.map((t: { id: string }) => t.id)).toEqual([task.id]);

  const activity = await (await request.get(`/api/v1/tasks/${task.id}/activity`, { headers })).json();
  expect(activity.activity.every((a: { actor: { handle: string }; via: string }) => a.actor.handle === handle && a.via === "api")).toBe(true);

  // In the UI, the history and comment carry the agent's name.
  await page.goto(`/tasks/${task.id}`);
  await expect(page.getByTestId("history")).toContainText("Test Bot set status to Waiting via API");
  await expect(page.getByTestId("comment").first()).toContainText("Test Bot");
  await expect(page.getByTestId("comment").first()).toContainText("agent");
});

test("the API rejects bad keys and bad input", async ({ page, request }) => {
  expect((await request.get("/api/v1/tasks")).status()).toBe(401);
  expect((await request.get("/api/v1/tasks", { headers: { authorization: "Bearer orc_nope_123" } })).status()).toBe(401);

  const handle = `val${Date.now().toString(36)}`;
  await page.goto("/settings");
  await page.getByLabel("Agent name").fill("Validator");
  await page.getByLabel("Agent handle").fill(handle);
  await page.getByRole("button", { name: "Add agent" }).click();
  const key = (await page.getByTestId("new-api-key").textContent())!.trim();
  const headers = { authorization: `Bearer ${key}` };

  const bad = await request.post("/api/v1/tasks", { headers, data: { title: "", status: "someday" } });
  expect(bad.status()).toBe(400);
  expect((await bad.json()).error.code).toBe("invalid_request");

  expect((await request.get("/api/v1/tasks/999999", { headers })).status()).toBe(404);

  // Without a list, a task lands in the first list (or a new Inbox).
  const noList = await request.post("/api/v1/tasks", { headers, data: { title: "Loose idea" } });
  expect(noList.status()).toBe(201);

  // Revoking cuts the key off immediately.
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  expect((await request.get("/api/v1/me", { headers })).status()).toBe(401);
});

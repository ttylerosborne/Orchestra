// Which agent has a task: claiming, releasing, finding them, and what Tyler sees.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { createAgent, createList, unique } from "./helpers";

type Agent = Awaited<ReturnType<typeof createAgent>>;
type Task = { id: string; number: number; title: string; status: string; claimed_by: { handle: string } | null; claimed_at: string | null };

async function newTask(request: APIRequestContext, agent: Agent, extra: object = {}): Promise<Task> {
  const res = await request.post("/api/v1/tasks", { headers: agent.headers, data: { title: unique("Oil the hinge"), ...extra } });
  expect(res.status()).toBe(201);
  return (await res.json()).task;
}
const act = (request: APIRequestContext, agent: Agent, task: Task, what: "claim" | "release") =>
  request.post(`/api/v1/tasks/${task.number}/${what}`, { headers: agent.headers });
const read = async (request: APIRequestContext, agent: Agent, task: Task): Promise<Task> =>
  (await (await request.get(`/api/v1/tasks/${task.id}`, { headers: agent.headers })).json()).task;
const patch = (request: APIRequestContext, agent: Agent, task: Task, data: object) =>
  request.patch(`/api/v1/tasks/${task.id}`, { headers: agent.headers, data });

test("an agent claims a task, another one is refused, and the first lets it go", async ({ page, request }) => {
  const [ann, bob] = [await createAgent(page, "Ann Bot"), await createAgent(page, "Bob Bot")];
  const task = await newTask(request, ann);
  expect(task).toMatchObject({ status: "todo", claimed_by: null, claimed_at: null });

  const res = await act(request, ann, task, "claim");
  expect(res.status()).toBe(200);
  const mine: Task = (await res.json()).task;
  expect(mine).toMatchObject({ status: "doing", claimed_by: { handle: ann.handle }, claimed_at: expect.any(String) });

  const refused = await act(request, bob, task, "claim");
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error).toMatchObject({ code: "conflict", message: expect.stringContaining(`@${ann.handle}`) });
  expect((await act(request, bob, task, "release")).status()).toBe(409);

  // Claiming it again changes nothing, the time included.
  expect((await (await act(request, ann, task, "claim")).json()).task).toEqual(mine);
  expect(await read(request, bob, task)).toEqual(mine);

  expect((await (await act(request, ann, task, "release")).json()).task).toMatchObject({ status: "todo", claimed_by: null, claimed_at: null });
  expect((await act(request, ann, task, "release")).status()).toBe(200);
  expect((await act(request, bob, task, "claim")).status()).toBe(200);

  const { activity } = await (await request.get(`/api/v1/tasks/${task.id}/activity`, { headers: ann.headers })).json();
  expect(activity.map((a: { actor: { handle: string } }) => a.actor.handle)).toEqual([bob.handle, ann.handle, ann.handle, ann.handle]);
});

test("when agents claim at the same moment, exactly one gets it", async ({ page, request }) => {
  const agents = [await createAgent(page, "Fast Bot"), await createAgent(page, "Faster Bot"), await createAgent(page, "Fastest Bot")];
  for (let round = 0; round < 5; round++) {
    const task = await newTask(request, agents[0]);
    const statuses = await Promise.all(agents.map(async (a) => (await act(request, a, task, "claim")).status()));
    expect([...statuses].sort()).toEqual([200, 409, 409]);
    expect((await read(request, agents[0], task)).claimed_by!.handle).toBe(agents[statuses.indexOf(200)].handle);
  }
});

test("claiming keeps waiting as it is, and a done or deleted task can't be claimed", async ({ page, request }) => {
  const ann = await createAgent(page, "Ann Bot");
  const waiting = await newTask(request, ann, { status: "waiting" });
  expect((await (await act(request, ann, waiting, "claim")).json()).task.status).toBe("waiting");
  expect((await (await act(request, ann, waiting, "release")).json()).task.status).toBe("waiting");

  const task = await newTask(request, ann);
  await act(request, ann, task, "claim");
  await patch(request, ann, task, { status: "done" });
  // The claim stays, so it still says who had it.
  expect(await read(request, ann, task)).toMatchObject({ status: "done", claimed_by: { handle: ann.handle } });
  const again = await act(request, ann, task, "claim");
  expect(again.status()).toBe(409);
  expect((await again.json()).error.message).toContain("already done");

  await request.delete(`/api/v1/tasks/${waiting.id}`, { headers: ann.headers });
  expect((await act(request, ann, waiting, "claim")).status()).toBe(404);
  expect((await act(request, ann, waiting, "release")).status()).toBe(404);
});

test("an agent finds its own tasks, free ones and taken ones", async ({ page, request }) => {
  const [ann, bob] = [await createAgent(page, "Ann Bot"), await createAgent(page, "Bob Bot")];
  const list_id = await createList(page, unique("Claims"));
  const [hers, his, free] = [await newTask(request, ann, { list_id }), await newTask(request, ann, { list_id }), await newTask(request, ann, { list_id })];
  await act(request, ann, hers, "claim");
  await act(request, bob, his, "claim");
  const find = async (claimed: string) => {
    const res = await request.get("/api/v1/tasks", { headers: ann.headers, params: { list_id, claimed } });
    return (await res.json()).tasks.map((t: Task) => t.id).sort();
  };
  expect(await find("me")).toEqual([hers.id]);
  expect(await find("none")).toEqual([free.id]);
  expect(await find("any")).toEqual([hers.id, his.id].sort());
});

test("Tyler sees who has a task, and can take it back", async ({ page, request }) => {
  const ann = await createAgent(page, "Ann Bot");
  const list_id = await createList(page, unique("Claims"));
  const task = await newTask(request, ann, { list_id });
  const free = await newTask(request, ann, { list_id });
  await act(request, ann, task, "claim");

  const row = (title: string) => page.getByTestId("task-row").filter({ hasText: title });
  await page.goto("/");
  await expect(row(task.title).getByTestId("claimed-by")).toHaveText("Ann Bot");
  await page.goto(`/lists/${list_id}`);
  await expect(row(task.title).getByTestId("claimed-by")).toHaveText("Ann Bot");
  await expect(row(free.title)).toBeVisible();
  await expect(row(free.title).getByTestId("claimed-by")).toHaveCount(0);

  await page.goto(`/tasks/${task.id}`);
  const claim = page.getByTestId("claim");
  await expect(claim).toContainText("Claimed by Ann Bot");
  await expect(page.getByTestId("history-item").first()).toContainText("claimed this");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await claim.getByRole("button", { name: "Release" }).click();
  await expect(claim).toHaveCount(0);
  await expect(page.getByLabel("Status")).toHaveValue("todo");
  await expect(page.getByTestId("history-item").first()).toContainText("Tyler");
  await expect(page.getByTestId("history-item").first()).toContainText("released this");
  expect(await read(request, ann, task)).toMatchObject({ status: "todo", claimed_by: null });
});

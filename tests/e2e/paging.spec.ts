import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgent, nyDate, unique } from "./helpers";

type Row = { id: string | number; title?: string };

async function setup(page: Page, request: APIRequestContext) {
  const { handle, headers } = await createAgent(page, "Page Turner");
  const get = async (path: string) => {
    const res = await request.get(`/api/v1${path}`, { headers });
    expect(res.ok(), `GET ${path} gave ${res.status()}`).toBe(true);
    return res.json();
  };
  const send = async (method: string, path: string, data?: object) => {
    const res = await request.fetch(`/api/v1${path}`, { method, headers, data });
    expect(res.ok(), `${method} ${path} gave ${res.status()}`).toBe(true);
    return res.status() === 204 ? null : res.json();
  };
  /** Reads a list two at a time until next_cursor is null. */
  const readAll = async (path: string, key: string) => {
    const rows: Row[] = [];
    let cursor: string | null = null;
    do {
      const body = await get(`${path}${path.includes("?") ? "&" : "?"}limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      expect(body[key].length).toBeLessThanOrEqual(2);
      rows.push(...body[key]);
      cursor = body.next_cursor;
    } while (cursor && rows.length < 100);
    return rows;
  };
  const expectSameAsWhole = async (path: string, key: string, count?: number) => {
    const whole = await get(path);
    expect(whole.next_cursor).toBeNull();
    if (count) expect(whole[key]).toHaveLength(count);
    expect((await readAll(path, key)).map((r) => r.id)).toEqual(whole[key].map((r: Row) => r.id));
  };
  return { handle, headers, get, send, readAll, expectSameAsWhole };
}

test("page by page gives the same as all at once, on every list", async ({ page, request }) => {
  const { handle, headers, get, send, readAll, expectSameAsWhole } = await setup(page, request);
  const { list } = await send("POST", "/lists", { name: unique("Paged") });
  // Every mix of priority and due date, with ties, so each part of the order gets used.
  const ids: string[] = [];
  for (const priority of ["low", null, "urgent", "low", null])
    for (const due_date of [null, "2026-12-24"]) ids.push((await send("POST", "/tasks", { title: "Paged", list_id: list.id, priority, due_date })).task.id);

  await expectSameAsWhole(`/tasks?list_id=${list.id}`, "tasks", 10);
  await expectSameAsWhole(`/tasks?list_id=${list.id}&sort=manual`, "tasks", 10);

  // Finished in this order. The last one was done from the start, so only its creation says when.
  await send("PATCH", `/tasks/${ids[6]}`, { status: "done" });
  await send("PATCH", `/tasks/${ids[3]}`, { status: "done" });
  const late = (await send("POST", "/tasks", { title: "Paged", list_id: list.id, status: "done" })).task.id;
  const finished = await get(`/tasks?list_id=${list.id}&sort=finished`);
  expect(finished.tasks.slice(0, 3).map((t: Row) => t.id)).toEqual([late, ids[3], ids[6]]);
  await expectSameAsWhole(`/tasks?list_id=${list.id}&sort=finished`, "tasks", 11);
  await send("DELETE", `/tasks/${late}`);

  for (const id of ids.slice(0, 5)) await send("DELETE", `/tasks/${id}`);
  await expectSameAsWhole(`/tasks?list_id=${list.id}&deleted=true`, "tasks", 6);

  const task = ids[9];
  for (let i = 0; i < 5; i++) {
    await send("POST", `/tasks/${task}/comments`, { body_md: `Comment ${i}` });
    const file = { name: `${i}.txt`, mimeType: "text/plain", buffer: Buffer.from("hello") };
    expect((await request.post(`/api/v1/tasks/${task}/files`, { headers, multipart: { file } })).ok()).toBe(true);
    await send("POST", "/docs", { title: unique("Paged doc"), list_id: list.id });
    await send("POST", "/messages", { body_md: `Note ${i} to @tyler` });
  }
  await expectSameAsWhole(`/tasks/${task}/comments`, "comments", 5);
  await expectSameAsWhole(`/tasks/${task}/files`, "files", 5);
  await expectSameAsWhole(`/tasks/${task}/activity`, "activity", 11);
  await expectSameAsWhole(`/docs?list_id=${list.id}`, "docs", 5);

  const { doc } = await send("POST", "/docs", { title: unique("Edited") });
  for (let i = 0; i < 4; i++) {
    await send("PATCH", `/docs/${doc.id}`, { body_md: `Version ${i}` });
    const file = { name: `${i}.txt`, mimeType: "text/plain", buffer: Buffer.from("hello") };
    expect((await request.post(`/api/v1/docs/${doc.id}/files`, { headers, multipart: { file } })).ok()).toBe(true);
  }
  await expectSameAsWhole(`/docs/${doc.id}/files`, "files", 4);
  await expectSameAsWhole(`/docs/${doc.id}/activity`, "activity", 9);

  // An agent can't mention itself, so others write to it. Two of them, because each can wake it only 3 times an hour.
  const others = [await createAgent(page, "Pen Pal"), await createAgent(page, "Second Pen Pal")];
  for (let i = 0; i < 5; i++) await request.post("/api/v1/messages", { headers: others[i % 2].headers, data: { body_md: `Hi @${handle}` } });
  await expectSameAsWhole("/inbox", "mentions", 5);

  // Other tests add lists while this runs, so only look at the ones made here.
  const made = [list.id];
  for (let i = 0; i < 4; i++) made.push((await send("POST", "/lists", { name: unique("Paged") })).list.id);
  const read = (await readAll("/lists?archived=all", "lists")).map((l) => l.id as string);
  if (read.length < 100) expect(read.filter((id) => made.includes(id))).toEqual(made);
  expect((await get("/lists?limit=1")).lists).toHaveLength(1);
});

test("a task added or finished between pages doesn't make another one repeat or go missing", async ({ page, request }) => {
  const { get, send } = await setup(page, request);
  const { list } = await send("POST", "/lists", { name: unique("Moving") });
  const add = async (title: string, extra = {}) => (await send("POST", "/tasks", { title, list_id: list.id, ...extra })).task.id;
  const one = await add("One");
  for (const title of ["Two", "Three", "Four"]) await add(title);
  const path = `/tasks?list_id=${list.id}&status=todo&limit=2`;

  const first = await get(path);
  expect(first.tasks.map((t: Row) => t.title)).toEqual(["One", "Two"]);
  await add("Jumps the queue", { priority: "urgent" });
  await send("PATCH", `/tasks/${one}`, { status: "done" });
  const second = await get(`${path}&cursor=${first.next_cursor}`);
  expect(second.tasks.map((t: Row) => t.title)).toEqual(["Three", "Four"]);
  expect(second.next_cursor).toBeNull();
});

test("a cursor that was changed, or is from another order, gets a clear 400", async ({ page, request }) => {
  const { headers, get, send } = await setup(page, request);
  const { list } = await send("POST", "/lists", { name: unique("Strict") });
  for (const title of ["One", "Two"]) await send("POST", "/tasks", { title, list_id: list.id });
  const { next_cursor } = await get(`/tasks?list_id=${list.id}&limit=1`);
  const made = (...parts: unknown[]) => Buffer.from(JSON.stringify(parts)).toString("base64url");

  const bad = [`sort=manual&cursor=${next_cursor}`, "cursor=nonsense", `cursor=${made("priority", "4")}`, `cursor=${made("priority", "4", "someday", "1", "1")}`, `cursor=${made("priority", 4, null, 1, 1)}`];
  for (const query of bad) {
    const res = await request.get(`/api/v1/tasks?list_id=${list.id}&${query}`, { headers });
    expect(res.status(), query).toBe(400);
    expect((await res.json()).error.message).toContain("next_cursor");
  }
});

test("the Today endpoint matches the Today screen", async ({ page, request }) => {
  const { get, send } = await setup(page, request);
  const { list } = await send("POST", "/lists", { name: unique("Today") });
  const make = async (kind: string, extra: object) => {
    const title = unique(kind);
    await send("POST", "/tasks", { title, list_id: list.id, priority: "urgent", ...extra });
    return title;
  };
  const expected = {
    overdue: await make("Late", { due_date: nyDate(-1), status: "doing" }),
    due_today: await make("Now", { due_date: nyDate() }),
    doing: await make("Busy", { status: "doing" }),
    waiting: await make("Stuck", { status: "waiting" }),
  };
  const finished = await make("Finished", { due_date: nyDate(), status: "done" });

  const today = await get("/today");
  expect(today.date).toBe(nyDate());
  await page.goto("/");
  for (const [group, title] of Object.entries(expected)) {
    const where = ["overdue", "due_today", "doing", "waiting"].filter((g) => today[g].some((t: Row) => t.title === title));
    expect(where, `${title} shows once`).toEqual([group]);
    await expect(page.getByTestId(`section-${group.replace("_", "-")}`).getByRole("link", { name: title })).toBeVisible();
  }
  expect(JSON.stringify(today)).not.toContain(finished);
});

test("an agent can look up who it can mention, without seeing any key", async ({ page, request }) => {
  const { handle, get } = await setup(page, request);
  const { actors } = await get("/actors");
  expect(actors[0]).toMatchObject({ kind: "human", active: true });
  const me = actors.find((a: { handle: string }) => a.handle === handle);
  expect(me).toMatchObject({ kind: "agent", display_name: "Page Turner", active: true });
  expect(Object.keys(me).sort()).toEqual(["active", "display_name", "handle", "id", "kind", "last_used_at"]);
});

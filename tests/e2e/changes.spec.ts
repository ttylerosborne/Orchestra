import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { WRITERS_LOCK } from "@/lib/db";
import type { Change } from "@/lib/repo/types";
import { TEST_DB } from "../../playwright.config";
import { createAgent, unique } from "./helpers";

type Row = Record<string, unknown> & { id: string };

async function setup(page: Page, request: APIRequestContext) {
  const { handle, headers } = await createAgent(page, "Sync Bot");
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
  const start = async (): Promise<string> => (await get("/changes?since=latest")).cursor;
  return { handle, headers, get, send, start };
}

/** A client that only ever reads the change stream. */
class Copy {
  rows = new Map<string, { type: string; item: Row }>();
  constructor(
    private get: (path: string) => Promise<{ changes: Change[]; cursor: string; has_more: boolean }>,
    private cursor?: string,
  ) {}

  async catchUp(limit = 100) {
    for (let more = true; more; ) {
      const page = await this.get(`/changes?limit=${limit}${this.cursor ? `&since=${this.cursor}` : ""}`);
      for (const c of page.changes) {
        if (c.item) this.rows.set(c.id, { type: c.type, item: c.item as Row });
        else this.rows.delete(c.id);
      }
      this.cursor = page.cursor;
      more = page.has_more;
    }
  }

  all(type: string) {
    return [...this.rows.values()].filter((r) => r.type === type).map((r) => r.item);
  }
}

const byId = (rows: Row[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
const without = (rows: Row[], ...keys: string[]) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k))) as Row);

test("a client that only applies changes ends up with the same state as a full fetch", async ({ page, request }) => {
  const { get, send, start } = await setup(page, request);
  const copy = new Copy(get, await start());
  const listIds: string[] = [];

  const expectSame = async () => {
    // A page of 3 splits up changes that were made together, which a client has to survive.
    await copy.catchUp(3);
    const lists = (await get("/lists?archived=all")).lists.filter((l: Row) => listIds.includes(l.id));
    expect(byId(copy.all("list"))).toEqual(byId(without(lists, "open_count")));

    const archived = new Set(copy.all("list").filter((l) => l.archived).map((l) => l.id));
    const tasks = (await Promise.all(listIds.map(async (id) => (await get(`/tasks?list_id=${id}`)).tasks))).flat();
    const shown = copy.all("task").filter((t) => !archived.has(t.list_id as string));
    expect(byId(shown)).toEqual(byId(without(tasks, "list_name", "subtask_count", "subtask_done")));

    const docs = (await Promise.all(listIds.map(async (id) => (await get(`/docs?list_id=${id}`)).docs))).flat();
    expect(byId(copy.all("doc"))).toEqual(byId(without(docs, "list_name")));

    const live = new Set(shown.map((t) => t.id));
    const comments = (await Promise.all(tasks.map(async (t: Row) => (await get(`/tasks/${t.id}/comments`)).comments))).flat();
    expect(byId(copy.all("comment").filter((c) => live.has(c.task_id as string)))).toEqual(byId(comments));
  };

  const list = async () => {
    const { list } = await send("POST", "/lists", { name: unique("Sync") });
    listIds.push(list.id);
    return list.id as string;
  };
  const task = async (list_id: string, title: string, parent_id?: string) =>
    (await send("POST", "/tasks", { title, list_id, parent_id })).task.id as string;

  const [home, away] = [await list(), await list()];
  const a = await task(home, "A");
  const b = await task(home, "B");
  const c = await task(home, "C");
  const child = await task(home, "Child", a);
  await send("POST", `/tasks/${a}/comments`, { body_md: "Hello" });
  const doc = (await send("POST", "/docs", { title: unique("Sync doc"), body_md: "One", list_id: home })).doc.id;
  await expectSame();

  // Edits, a new order, a move that takes a subtask along, and a change of parent.
  await send("PATCH", `/tasks/${b}`, { title: "B, edited", status: "done", priority: "high" });
  await send("PATCH", `/tasks/${c}`, { after_id: null });
  await send("PATCH", `/lists/${away}`, { after_id: null, color: "teal" });
  await expectSame();
  await send("PATCH", `/tasks/${a}`, { list_id: away });
  await send("PATCH", `/tasks/${b}`, { parent_id: c });
  await send("PATCH", `/docs/${doc}`, { body_md: "One and two" });
  await expectSame();

  // Deleting takes the subtask along, restoring brings both back.
  await send("DELETE", `/tasks/${a}`);
  await send("DELETE", `/docs/${doc}`);
  await expectSame();
  expect(copy.rows.has(child)).toBe(false);
  await send("POST", `/tasks/${a}/restore`);
  await send("POST", `/docs/${doc}/restore`);
  await expectSame();
  expect(copy.rows.has(child)).toBe(true);

  await send("PATCH", `/lists/${home}`, { archived: true });
  await expectSame();
  await send("PATCH", `/lists/${home}`, { archived: false });
  await expectSame();
});

test("starting without a cursor builds the whole copy from nothing", async ({ page, request }) => {
  const { get, send } = await setup(page, request);
  const { list } = await send("POST", "/lists", { name: unique("Fresh start") });
  const { task } = await send("POST", "/tasks", { title: "Old enough", list_id: list.id });
  const copy = new Copy(get);
  await copy.catchUp(500);
  expect(copy.rows.get(list.id)?.item.name).toBe(list.name);
  expect(copy.rows.get(task.id)?.item.title).toBe("Old enough");
  const lists = (await get("/lists?archived=all")).lists;
  expect(copy.all("list").map((l) => l.id).sort()).toEqual(lists.map((l: Row) => l.id).sort());
});

test("each change says what happened and who did it, once per thing", async ({ page, request }) => {
  const { handle, get, send, start } = await setup(page, request);
  const since = await start();
  const { task } = await send("POST", "/tasks", { title: "First title" });
  await send("PATCH", `/tasks/${task.id}`, { title: "Second title" });
  const gone = (await send("POST", "/tasks", { title: "Short life" })).task;
  await send("DELETE", `/tasks/${gone.id}`);

  const first = await get(`/changes?since=${since}&types=task`);
  expect(first).toMatchObject({ has_more: false });
  expect(first.changes).toEqual([
    expect.objectContaining({ type: "task", id: task.id, action: "created", via: "api", item: expect.objectContaining({ title: "Second title" }) }),
    expect.objectContaining({ type: "task", id: gone.id, action: "deleted", item: null }),
  ]);
  expect(first.changes[0].actor.handle).toBe(handle);

  await send("PATCH", `/tasks/${task.id}`, { status: "doing" });
  const second = await get(`/changes?since=${first.cursor}&types=task`);
  expect(second.changes.map((c: Change) => [c.id, c.action])).toEqual([[task.id, "updated"]]);
  expect((await get(`/changes?since=${second.cursor}`)).changes).toEqual([]);
});

test("types filters, and a mention that is seen comes back as a change to its message", async ({ page, request }) => {
  const { handle, headers, get, send, start } = await setup(page, request);
  const other = await createAgent(page, "Sender Bot");
  const since = await start();
  await send("POST", "/lists", { name: unique("Not asked for") });
  const posted = await request.post("/api/v1/messages", { headers: other.headers, data: { body_md: `Hi @${handle}` } });
  const { message } = await posted.json();

  const first = await get(`/changes?since=${since}&types=message,doc`);
  expect(first.changes.map((c: Change) => [c.type, c.id, c.action])).toEqual([["message", message.id, "created"]]);
  await request.patch(`/api/v1/inbox/${message.mentions[0].id}`, { headers, data: { status: "seen" } });
  const { changes } = await get(`/changes?since=${first.cursor}&types=message`);
  expect(changes).toEqual([expect.objectContaining({ id: message.id, action: "updated" })]);
  expect(changes[0].item.mentions[0].status).toBe("seen");
});

test("a new order reaches the stream but stays out of the history", async ({ page, request }) => {
  const { get, send, start } = await setup(page, request);
  const { list } = await send("POST", "/lists", { name: unique("Order") });
  const first = (await send("POST", "/tasks", { title: "First", list_id: list.id })).task;
  const second = (await send("POST", "/tasks", { title: "Second", list_id: list.id })).task;
  const since = await start();
  await send("PATCH", `/tasks/${second.id}`, { after_id: null });

  const { changes } = await get(`/changes?since=${since}`);
  expect(changes.map((c: Change) => [c.id, c.action])).toEqual([[second.id, "updated"]]);
  expect(changes[0].item.position).toBeLessThan(first.position);
  expect((await get(`/tasks/${second.id}/activity`)).activity.map((a: { action: string }) => a.action)).toEqual(["created"]);
});

test("text typed in a doc and taken back out reaches a client that read it in between", async ({ page, request }) => {
  const { get, send, start } = await setup(page, request);
  const { doc } = await send("POST", "/docs", { title: unique("Typing"), body_md: "As it was" });
  const cursor = await start();
  const inHistory = async () => (await get(`/docs/${doc.id}/activity`)).activity.length;
  const before = await inHistory();

  const { edit_id } = await send("PUT", `/docs/${doc.id}/body`, { body_md: "As it was, and more" });
  const first = await get(`/changes?since=${cursor}`);
  expect(first.changes.map((c: Change) => c.id)).toEqual([doc.id]);

  const back = await send("PUT", `/docs/${doc.id}/body`, { body_md: "As it was", edit_id });
  expect(back.edit_id).toBeNull();
  expect(await inHistory()).toBe(before);
  const second = await get(`/changes?since=${first.cursor}`);
  expect(second.changes.map((c: Change) => [c.id, c.action, (c.item as unknown as Row).body_length])).toEqual([[doc.id, "updated", 9]]);
});

test("a slow write that commits after a quicker one is not skipped", async ({ page, request }) => {
  const { handle, get, send, start } = await setup(page, request);
  const { list } = await send("POST", "/lists", { name: unique("Slow") });
  const since = await start();
  const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  try {
    let reading!: ReturnType<typeof get>;
    let answered = false;
    // Stands in for a write in the app: it takes the shared lock first, like tx() does.
    await sql.begin(async (t) => {
      await t`select pg_advisory_xact_lock_shared(${WRITERS_LOCK})`;
      await t`
        insert into tasks (list_id, title, created_by, updated_by)
        select ${list.id}, 'Slow', id, id from actors where handle = ${handle}`;
      await send("POST", "/tasks", { title: "Quick", list_id: list.id });
      reading = get(`/changes?since=${since}`).then((r) => ((answered = true), r));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(answered, "the read waits for the write in progress").toBe(false);
    });
    const { changes } = await reading;
    expect(changes.map((c: Change) => (c.item as Row).title)).toEqual(["Slow", "Quick"]);
  } finally {
    await sql.end();
  }
});

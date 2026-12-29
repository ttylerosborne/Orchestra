// The nightly job that clears out uploads nobody finished.
import { existsSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createAgent } from "./helpers";

const CRON_KEY = "e2e-cron-key"; // the same as in webhooks.spec.ts, which shares the database
const FILES = "test-results/files";
const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });

test.beforeAll(async () => {
  await sql`insert into server_settings (name, value) values ('cron_key', ${CRON_KEY}) on conflict (name) do update set value = excluded.value`;
});
test.afterAll(async () => {
  await sql.end();
});

test("removes an upload that was never finished, and keeps attached, removed and new files", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Half Done");
  const { task } = await (await request.post("/api/v1/tasks", { headers, data: { title: "Has files" } })).json();
  const upload = async (finish: boolean) => {
    const start = await request.post(`/api/v1/tasks/${task.id}/files/upload-url`, { headers, data: { filename: "note.txt", size_bytes: 5 } });
    const { upload, upload_token } = await start.json();
    expect((await request.put(upload.url, { headers: upload.headers, data: Buffer.from("hello") })).ok()).toBe(true);
    const saved = JSON.parse(Buffer.from(new URL(upload.url).searchParams.get("token")!.split(".")[0], "base64url").toString()).path as string;
    const id = finish ? (await (await request.post("/api/v1/files", { headers, data: { upload_token } })).json()).file.id : null;
    return { id, saved, onDisk: path.join(FILES, saved) };
  };
  const unfinished = await upload(false);
  const attached = await upload(true);
  const removed = await upload(true);
  const stillGoing = await upload(false);
  expect((await request.delete(`/api/v1/files/${removed.id}`, { headers })).status()).toBe(204);
  const pending = async () => (await sql`select storage_path from pending_uploads`).map((r) => r.storage_path);
  expect(await pending()).toEqual(expect.arrayContaining([unfinished.saved, stillGoing.saved]));
  expect(await pending()).not.toContain(attached.saved);
  await sql`update pending_uploads set started_at = now() - interval '25 hours' where storage_path = ${unfinished.saved}`;
  // As after restoring an older backup: a file whose row is gone from attachments, and that isn't noted as unfinished.
  const unknown = await upload(true);
  await sql`update attachments set storage_path = 'moved-' || storage_path where storage_path = ${unknown.saved}`;

  const clean = (key = CRON_KEY) => request.post("/api/cron/uploads", { headers: { authorization: `Bearer ${key}` } });
  expect((await clean("wrong")).status()).toBe(401);
  expect((await clean(headers.authorization.replace("Bearer ", ""))).status(), "an agent key is not enough").toBe(401);
  expect((await request.post("/api/cron/uploads")).status()).toBe(401);
  expect(existsSync(unfinished.onDisk)).toBe(true);

  const done = await clean();
  expect(done.status()).toBe(200);
  expect(await done.json()).toEqual({ removed: 1 });
  expect(existsSync(unfinished.onDisk)).toBe(false);
  // A removed file is only hidden, and can be brought back.
  for (const f of [attached, removed, stillGoing, unknown]) expect(existsSync(f.onDisk)).toBe(true);
  expect(await (await request.get(`/api/v1/files/${attached.id}/content`, { headers })).text()).toBe("hello");
  expect(await (await clean()).json()).toEqual({ removed: 0 });
});

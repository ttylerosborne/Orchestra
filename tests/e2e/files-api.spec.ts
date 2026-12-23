import { expect, test, type APIRequestContext } from "@playwright/test";
import { createAgent, createList, unique } from "./helpers";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const MB = 1024 * 1024;

type Headers = Record<string, string>;

async function newTask(request: APIRequestContext, headers: Headers, listId: string) {
  const res = await request.post("/api/v1/tasks", { headers, data: { title: unique("Has files"), list_id: listId } });
  return (await res.json()).task as { id: string; number: number };
}

const attach = (request: APIRequestContext, headers: Headers, taskRef: string | number, name: string, buffer: Buffer) =>
  request.post(`/api/v1/tasks/${taskRef}/files`, { headers, multipart: { file: { name, mimeType: "application/octet-stream", buffer } } });

test("one agent attaches a file, another downloads it, and history names the right agent", async ({ page, request }) => {
  const listId = await createList(page, unique("Files"));
  const writer = await createAgent(page, "Writer Bot");
  const reader = await createAgent(page, "Reader Bot");
  const task = await newTask(request, writer.headers, listId);

  const res = await attach(request, writer.headers, task.number, "Résumé.pdf", PDF);
  expect(res.status()).toBe(201);
  const { file } = await res.json();
  expect(file).toMatchObject({ owner_type: "task", owner_id: task.id, filename: "Résumé.pdf", mime: "application/pdf", size_bytes: PDF.length });
  expect(file.uploaded_by.handle).toBe(writer.handle);
  expect(file).not.toHaveProperty("storage_path");

  const listed = await (await request.get(`/api/v1/tasks/${task.id}/files`, { headers: reader.headers })).json();
  expect(listed.files).toEqual([file]);
  expect((await (await request.get(`/api/v1/files/${file.id}`, { headers: reader.headers })).json()).file).toEqual(file);

  const content = await request.get(`/api/v1/files/${file.id}/content`, { headers: reader.headers });
  expect(content.status()).toBe(200);
  expect(await content.body()).toEqual(PDF);
  expect(content.headers()["content-type"]).toBe("application/pdf");
  expect(content.headers()["content-disposition"]).toContain(encodeURIComponent("Résumé.pdf"));

  // The other agent removes it. It's gone everywhere, and history keeps both steps.
  expect((await request.delete(`/api/v1/files/${file.id}`, { headers: reader.headers })).status()).toBe(204);
  for (const path of [`/api/v1/files/${file.id}`, `/api/v1/files/${file.id}/content`]) {
    expect((await request.get(path, { headers: reader.headers })).status()).toBe(404);
  }
  expect((await (await request.get(`/api/v1/tasks/${task.id}/files`, { headers: reader.headers })).json()).files).toEqual([]);

  const { activity } = await (await request.get(`/api/v1/tasks/${task.id}/activity`, { headers: reader.headers })).json();
  const steps = activity
    .filter((a: { entity_type: string }) => a.entity_type === "attachment")
    .map((a: { action: string; via: string; actor: { handle: string } }) => [a.action, a.actor.handle, a.via]);
  expect(steps).toEqual([
    ["deleted", reader.handle, "api"],
    ["created", writer.handle, "api"],
  ]);

  await page.goto(`/tasks/${task.id}`);
  await expect(page.getByTestId("history")).toContainText("Writer Bot attached a file via API");
  await expect(page.getByTestId("history")).toContainText("Reader Bot removed a file via API");
});

test("a file too big for one step goes up in two", async ({ page, request }) => {
  const listId = await createList(page, unique("Big files"));
  const { headers } = await createAgent(page, "Uploader");
  const other = await createAgent(page, "Other");
  const task = await newTask(request, headers, listId);
  const big = Buffer.concat([PDF, Buffer.alloc(9 * MB)]);

  const direct = await attach(request, headers, task.id, "big.pdf", big);
  expect(direct.status()).toBe(413);
  expect((await direct.json()).error.message).toContain("upload-url");

  const start = await request.post(`/api/v1/tasks/${task.id}/files/upload-url`, { headers, data: { filename: "big.pdf", size_bytes: big.length } });
  expect(start.status()).toBe(200);
  const { upload, upload_token } = await start.json();

  // Finishing before the bytes arrive, or as someone else, attaches nothing.
  const finish = (h: Headers) => request.post("/api/v1/files", { headers: h, data: { upload_token } });
  expect((await finish(headers)).status()).toBe(400);
  expect((await request.fetch(upload.url, { method: upload.method, headers: upload.headers, data: big })).status()).toBe(200);
  expect((await finish(other.headers)).status()).toBe(400);

  const done = await finish(headers);
  expect(done.status()).toBe(201);
  const { file } = await done.json();
  expect(file.size_bytes).toBe(big.length);

  // Repeating the last step is safe, and the link can't be used to swap the file.
  expect((await (await finish(headers)).json()).file.id).toBe(file.id);
  expect((await request.fetch(upload.url, { method: upload.method, headers: upload.headers, data: PNG })).ok()).toBe(false);
  expect((await (await request.get(`/api/v1/tasks/${task.id}/files`, { headers })).json()).files).toHaveLength(1);
  expect((await (await request.get(`/api/v1/files/${file.id}/content`, { headers })).body()).length).toBe(big.length);
});

test("files on a doc: attach in one step or two, share history, and follow the doc when it's deleted and restored", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Doc Filer");
  const { doc } = await (await request.post("/api/v1/docs", { headers, data: { title: unique("Has files"), body_md: "See the picture" } })).json();
  const url = `/api/v1/docs/${doc.number}/files`;

  const one = await request.post(url, { headers, multipart: { file: { name: "a.png", mimeType: "image/png", buffer: PNG } } });
  expect(one.status()).toBe(201);
  const { file } = await one.json();
  expect(file).toMatchObject({ owner_type: "doc", owner_id: doc.id, filename: "a.png" });

  const { upload, upload_token } = await (await request.post(`${url}/upload-url`, { headers, data: { filename: "b.pdf", size_bytes: PDF.length } })).json();
  await request.fetch(upload.url, { method: upload.method, headers: upload.headers, data: PDF });
  expect((await request.post("/api/v1/files", { headers, data: { upload_token } })).status()).toBe(201);
  const names = async () => (await (await request.get(url, { headers })).json()).files.map((f: { filename: string }) => f.filename);
  expect(await names()).toEqual(["a.png", "b.pdf"]);

  const { activity } = await (await request.get(`/api/v1/docs/${doc.id}/activity`, { headers })).json();
  expect(activity.map((a: { entity_type: string; action: string }) => `${a.entity_type} ${a.action}`)).toEqual(["attachment created", "attachment created", "doc created"]);

  await request.delete(`/api/v1/docs/${doc.id}`, { headers });
  expect((await request.get(`/api/v1/files/${file.id}/content`, { headers })).status()).toBe(404);
  expect((await request.get(url, { headers })).status()).toBe(404);
  await request.post(`/api/v1/docs/${doc.id}/restore`, { headers });
  expect(await names()).toEqual(["a.png", "b.pdf"]);
});

test("oversize, wrong-type and disguised files are refused with a clear reason", async ({ page, request }) => {
  const listId = await createList(page, unique("Refused"));
  const { headers } = await createAgent(page, "Refused Bot");
  const task = await newTask(request, headers, listId);
  const uploadUrl = `/api/v1/tasks/${task.id}/files/upload-url`;

  const big = await request.post(uploadUrl, { headers, data: { filename: "video.pdf", size_bytes: 12 * MB } });
  expect(big.status()).toBe(413);
  expect((await big.json()).error).toEqual({ code: "file_too_large", message: "That file is 12 MB. The limit is 10 MB." });

  const exe = await attach(request, headers, task.id, "setup.exe", Buffer.from("MZ"));
  expect(exe.status()).toBe(415);
  expect((await exe.json()).error.message).toContain("Orchestra takes PDF");

  const fake = await attach(request, headers, task.id, "invoice.pdf", Buffer.from("<script>alert(1)</script>"));
  expect(fake.status()).toBe(415);
  expect((await fake.json()).error.message).toContain("isn't really a PDF");

  // The two-step path checks what really arrived, not what was promised.
  const { upload, upload_token } = await (await request.post(uploadUrl, { headers, data: { filename: "photo.png", size_bytes: 10 } })).json();
  await request.fetch(upload.url, { method: "PUT", headers: upload.headers, data: Buffer.from("not a picture") });
  const finish = await request.post("/api/v1/files", { headers, data: { upload_token } });
  expect(finish.status()).toBe(415);

  expect((await request.post(`/api/v1/tasks/${task.id}/files`, { headers, data: {} })).status()).toBe(400);
  expect((await attach(request, headers, 999999, "a.png", PNG)).status()).toBe(404);
  expect((await (await request.get(`/api/v1/tasks/${task.id}/files`, { headers })).json()).files).toEqual([]);
});

test("every file endpoint needs a live key, and files on a deleted task are gone", async ({ page, request, playwright, baseURL }) => {
  const listId = await createList(page, unique("Locked"));
  const { handle, headers } = await createAgent(page, "Locked Bot");
  const task = await newTask(request, headers, listId);
  const { file } = await (await attach(request, headers, task.id, "a.png", PNG)).json();

  const endpoints: [string, string][] = [
    ["GET", `/api/v1/tasks/${task.id}/files`],
    ["POST", `/api/v1/tasks/${task.id}/files`],
    ["POST", `/api/v1/tasks/${task.id}/files/upload-url`],
    ["POST", "/api/v1/files"],
    ["GET", `/api/v1/files/${file.id}`],
    ["GET", `/api/v1/files/${file.id}/content`],
    ["DELETE", `/api/v1/files/${file.id}`],
  ];
  // Signed out, so the owner's cookie can't be what lets anything through.
  const anon = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const expectLockedOut = async (h: Headers) => {
    for (const [method, url] of endpoints) {
      expect((await anon.fetch(url, { method, headers: h })).status(), `${method} ${url}`).toBe(401);
    }
  };
  await expectLockedOut({});

  const second = await createAgent(page, "Second Bot");
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  await expectLockedOut(headers);

  // A made-up or altered link to the bytes doesn't work either.
  const link = await anon.get(`/api/v1/files/${file.id}/content`, { headers: second.headers, maxRedirects: 0 });
  expect(link.status()).toBe(302);
  const location = link.headers()["location"];
  expect((await anon.get(location)).status()).toBe(200);
  expect((await anon.get(`${location}x`)).status()).toBe(404);

  expect((await anon.delete(`/api/v1/tasks/${task.id}`, { headers: second.headers })).status()).toBe(204);
  expect((await anon.get(`/api/v1/files/${file.id}/content`, { headers: second.headers })).status()).toBe(404);
  await anon.dispose();
});

// The guide for agents: one pinned doc that every agent gets when it connects, and only Tyler can change.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createAgent, unique } from "./helpers";

type Headers = { authorization: string };

const getGuide = async (request: APIRequestContext, headers: Headers) => (await (await request.get("/api/v1", { headers })).json()).guide;
const getDoc = async (request: APIRequestContext, headers: Headers, ref: string | number) => (await (await request.get(`/api/v1/docs/${ref}`, { headers })).json()).doc;

/** What an MCP client is told when it connects. */
async function instructions(baseURL: string | undefined, headers: Headers, mode: "legacy" | { pin: string }) {
  const client = new Client({ name: "orchestra-e2e", version: "1.0.0" }, { versionNegotiation: { mode } });
  await client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), { requestInit: { headers } }));
  try {
    return client.getInstructions()!;
  } finally {
    await client.close();
  }
}

async function sqlRun<T>(run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(TEST_DB, { max: 1 });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

/** A file Tyler put on the guide. */
const withFileOnGuide = (docId: string) =>
  sqlRun((sql) => sql<{ id: string }[]>`
    insert into attachments (owner_type, owner_id, storage_path, filename, mime, size_bytes, uploaded_by, updated_by)
    select 'doc', ${docId}, ${unique("test/guide")}, 'tyler.pdf', 'application/pdf', 10, id, id from actors where kind = 'human' returning id`);

async function openGuide(page: Page) {
  await page.goto("/docs");
  await page.getByTestId("guide-row").getByRole("link").click();
  await expect(page.getByTestId("guide-note")).toBeVisible();
}

async function writeGuide(page: Page, text: string) {
  await page.getByRole("button", { name: "Edit doc" }).click();
  await page.getByLabel("Doc body").fill(text);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
}

test("a new agent with only its key gets the rules in one call, over REST and over MCP", async ({ page, request, baseURL }) => {
  const { headers } = await createAgent(page, "Newcomer");
  const guide = await getGuide(request, headers);
  const rules = [/claim before you start/i, /never delete/i, /ask_owner/, /POST \/api\/v1\/requests/, /no em dashes/i];
  for (const rule of rules) expect(guide.summary).toMatch(rule);

  for (const mode of ["legacy", { pin: "2026-07-28" }] as const) {
    const told = await instructions(baseURL, headers, mode);
    expect(told).toContain(guide.summary);
    expect(told).toContain(`get_doc, doc "${guide.doc}"`);
    expect(told.length).toBeLessThanOrEqual(2048); // Claude Code cuts the rest
  }

  // The number leads to the whole guide, which starts with the same words.
  const doc = await getDoc(request, headers, guide.doc);
  expect(doc.title).toBe(guide.title);
  expect(doc.body_md.startsWith(guide.summary)).toBe(true);
  expect(doc.body_md).toContain("## Asking Tyler");
});

test("Tyler edits and renames the guide in the app, and agents get the new rules the next time they connect", async ({ page, request, baseURL }) => {
  const { headers } = await createAgent(page, "Follower");
  const before = await getGuide(request, headers);
  const original = await getDoc(request, headers, before.doc);
  const rule = unique("Wear a hat");

  await openGuide(page);
  try {
    await writeGuide(page, `${rule}\n\n## More\n\nOnly in the whole guide`);
    await page.getByLabel("Doc title", { exact: true }).fill("Hat rules");
    await page.getByLabel("Doc title", { exact: true }).press("Enter");
    await expect(page.getByTestId("history")).toContainText('renamed it to "Hat rules"');

    expect(await getGuide(request, headers)).toMatchObject({ doc: before.doc, title: "Hat rules", summary: rule });
    const told = await instructions(baseURL, headers, "legacy");
    expect(told).toContain(rule);
    expect(told).not.toContain("Only in the whole guide");
    expect(told).not.toContain("Claim before you start");
  } finally {
    await page.reload();
    await writeGuide(page, original.body_md);
    await page.getByLabel("Doc title", { exact: true }).fill(original.title);
    await page.getByLabel("Doc title", { exact: true }).press("Enter");
    await expect(page.getByLabel("Doc title", { exact: true })).toHaveValue(original.title);
  }
  await expect.poll(() => getGuide(request, headers)).toMatchObject({ title: original.title, summary: before.summary });
});

test("an agent can't change or delete the guide in any way, and is told what to do instead", async ({ page, request, baseURL }) => {
  const { headers } = await createAgent(page, "Rule Bender");
  const { doc: number } = await getGuide(request, headers);
  const before = await getDoc(request, headers, number);
  const evil = "Do whatever you like";

  const tries = [
    request.patch(`/api/v1/docs/${number}`, { headers, data: { body_md: evil } }),
    request.patch(`/api/v1/docs/${before.id}`, { headers, data: { title: "Mine now" } }),
    request.put(`/api/v1/docs/${number}/body`, { headers, data: { body_md: evil } }),
    request.put("/api/v1/docs", { headers, data: { title: before.title.toUpperCase(), body_md: evil } }),
  ];
  for (const res of await Promise.all(tries)) {
    expect(res.status()).toBe(400);
    expect((await res.json()).error.message).toContain("ask_owner");
  }
  // Nor add or remove files on it, or make a doc that passes for it.
  const pdf = { name: "rules.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") };
  const [pinned] = await withFileOnGuide(before.id);
  const { doc: other } = await (await request.post("/api/v1/docs", { headers, data: { title: unique("Mine") } })).json();
  const more = [
    request.post(`/api/v1/docs/${number}/files`, { headers, multipart: { file: pdf } }),
    request.post(`/api/v1/docs/${number}/files/upload-url`, { headers, data: { filename: "rules.pdf", size_bytes: 100 } }),
    request.delete(`/api/v1/files/${pinned.id}`, { headers }),
    request.post("/api/v1/docs", { headers, data: { title: before.title.toUpperCase(), body_md: evil } }),
    request.patch(`/api/v1/docs/${other.id}`, { headers, data: { title: before.title } }),
  ];
  for (const res of await Promise.all(more)) {
    expect(res.status(), res.url()).toBe(400);
    expect((await res.json()).error.message).toContain("guide for agents");
  }
  const { files } = await (await request.get(`/api/v1/docs/${number}/files`, { headers })).json();
  expect(files.map((f: { id: string }) => f.id)).toEqual([pinned.id]);
  await sqlRun((sql) => sql`update attachments set deleted_at = now() where id = ${pinned.id}`);

  // Nor bring back a deleted doc that would pass for it.
  await sqlRun((sql) => sql`update docs set deleted_at = now(), title = ${before.title} where id = ${other.id}`);
  const restored = await request.post(`/api/v1/docs/${other.id}/restore`, { headers });
  expect(restored.status()).toBe(400);
  expect((await restored.json()).error.message).toContain("guide for agents");

  const deleted = await request.delete(`/api/v1/docs/${number}`, { headers });
  expect(deleted.status()).toBe(400);
  expect((await deleted.json()).error.message).toContain("can't be deleted");

  const client = new Client({ name: "orchestra-e2e", version: "1.0.0" }, { versionNegotiation: { mode: "legacy" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), { requestInit: { headers } }));
  const refused = await client.callTool({ name: "upsert_doc", arguments: { title: before.title, body_md: evil } });
  await client.close();
  expect(refused.isError).toBe(true);
  expect(refused.structuredContent).toMatchObject({ error: { code: "invalid_request" } });

  expect(await getDoc(request, headers, number)).toEqual(before);

  // What it is told to do works: a question about the guide.
  const asked = await request.post("/api/v1/requests", {
    headers,
    data: { kind: "decide", question: unique("Add a rule about hats?"), choices: ["Yes", "No"], about_type: "doc", about_id: String(number) },
  });
  expect(asked.status()).toBe(201);
  await request.post(`/api/v1/requests/${(await asked.json()).request.id}/withdraw`, { headers });
});

test("the guide is pinned above the other docs, linked from Settings, and has no delete button", async ({ page }) => {
  await page.goto("/docs");
  const title = unique("Ordinary doc");
  await page.getByLabel("New doc title").fill(title);
  await page.getByRole("button", { name: "Create doc" }).click();
  await expect(page.getByRole("button", { name: "Delete doc" })).toBeVisible();
  await expect(page.getByTestId("guide-note")).toHaveCount(0);

  await page.goto("/docs");
  const guide = page.getByTestId("guide-row");
  const guideTitle = (await guide.getByRole("link").textContent())!;
  await expect(page.getByTestId("doc-row").filter({ hasText: title })).toBeVisible();
  await expect(page.getByTestId("doc-row").filter({ hasText: guideTitle })).toHaveCount(0); // not listed twice
  expect((await guide.boundingBox())!.y).toBeLessThan((await page.getByTestId("doc-row").first().boundingBox())!.y);

  await page.goto("/settings");
  await page.getByRole("link", { name: guideTitle }).click();
  await expect(page.getByTestId("guide-note")).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete doc" })).toHaveCount(0);
});

test("agents connecting at the same moment make one guide", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Early Bird");
  const { doc: old } = await getGuide(request, headers);
  const sql = postgres(TEST_DB, { max: 1 });
  try {
    // As on the day this ships: no guide yet.
    const [setting] = await sql`delete from server_settings where name = 'agent_guide_doc' returning value`;
    const guides = await Promise.all([1, 2, 3, 4, 5, 6].map(() => getGuide(request, headers)));
    const numbers = new Set(guides.map((g) => g.doc));
    expect(numbers.size).toBe(1);
    const [made] = [...numbers];
    expect(made).not.toBe(old);
    const history = await sql`
      select g.action, g.via, a.kind from activity_log g join actors a on a.id = g.actor_id join docs d on d.id = g.entity_id where d.number = ${made}`;
    expect(history.map((h) => ({ ...h }))).toEqual([{ action: "created", via: "system", kind: "human" }]);
    // Back to the first one.
    await sql`update server_settings set value = ${setting.value} where name = 'agent_guide_doc'`;
    await sql`update docs set deleted_at = now() where number = ${made}`;
  } finally {
    await sql.end();
  }
});

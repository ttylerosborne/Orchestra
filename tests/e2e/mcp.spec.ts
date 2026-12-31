// Contract tests for the MCP endpoint, through the official MCP client, the way an agent connects.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createAgent, createList, revokeAgent, unique } from "./helpers";

type Headers = { authorization: string };
type Agent = { handle: string; headers: Headers };
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TOOLS = [
  "search",
  "list_tasks",
  "get_task",
  "create_task",
  "update_task",
  "claim_task",
  "release_task",
  "add_comment",
  "get_doc",
  "upsert_doc",
  "post_message",
  "get_inbox",
  "ack_mention",
  "ask_owner",
  "list_requests",
  "get_request",
  "withdraw_request",
];

// REST endpoints that have no MCP tool, on purpose. A new REST endpoint must be given a tool or be
// added here, or the "stay in step" test fails. Files and deletes are the main things left out.
const REST_ONLY = [
  "GET /api/v1",
  "GET /api/v1/openapi.json",
  "GET /api/v1/me",
  "GET /api/v1/actors",
  "GET /api/v1/today",
  "GET /api/v1/health",
  "GET /api/v1/errors",
  "GET /api/v1/changes",
  "GET /api/v1/lists",
  "POST /api/v1/lists",
  "GET /api/v1/lists/:id",
  "PATCH /api/v1/lists/:id",
  "DELETE /api/v1/tasks/:id",
  "POST /api/v1/tasks/:id/restore",
  "GET /api/v1/tasks/:id/files",
  "POST /api/v1/tasks/:id/files",
  "POST /api/v1/tasks/:id/files/upload-url",
  "POST /api/v1/files",
  "GET /api/v1/files/:id",
  "GET /api/v1/files/:id/content",
  "DELETE /api/v1/files/:id",
  "GET /api/v1/tasks/:id/activity",
  "GET /api/v1/messages",
  "GET /api/v1/threads",
  "POST /api/v1/docs",
  "PATCH /api/v1/docs/:id",
  "PUT /api/v1/docs/:id/body",
  "DELETE /api/v1/docs/:id",
  "POST /api/v1/docs/:id/restore",
  "GET /api/v1/docs/:id/activity",
  "GET /api/v1/docs/:id/files",
  "POST /api/v1/docs/:id/files",
  "POST /api/v1/docs/:id/files/upload-url",
  "GET /api/v1/usage",
];

function mcpUrl(baseURL: string | undefined) {
  return new URL("/api/mcp", baseURL);
}

const open: Client[] = [];
test.afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

// The two kinds of client in use: the 2026-07-28 protocol (no handshake, every request stands alone)
// and the 2025 one that starts with initialize. The tool tests run once as each.
const ERAS = [
  { name: "2026-07-28 client", mode: { pin: "2026-07-28" }, version: "2026-07-28" },
  { name: "2025 client", mode: "legacy", version: "2025-11-25" },
] as const;
let era: (typeof ERAS)[number] = ERAS[0];

async function connect(baseURL: string | undefined, headers?: Headers) {
  const client = new Client({ name: "orchestra-e2e", version: "1.0.0" }, { versionNegotiation: { mode: era.mode } });
  await client.connect(new StreamableHTTPClientTransport(mcpUrl(baseURL), { requestInit: { headers } }));
  open.push(client);
  return client;
}

/** Calls a tool and returns its structured answer. Fails the test if the tool reports an error. */
async function call(client: Client, name: string, args: Json = {}): Promise<Json> {
  const res = await client.callTool({ name, arguments: args });
  expect(res.isError, JSON.stringify(res.content)).toBeFalsy();
  // The text form is the same data, for clients that only read text.
  expect(JSON.parse((res.content as { text: string }[])[0].text)).toEqual(res.structuredContent);
  return res.structuredContent as Json;
}

/** Calls a tool that should refuse, and returns the error it reports. */
async function callError(client: Client, name: string, args: Json = {}): Promise<Json> {
  const res = await client.callTool({ name, arguments: args });
  expect(res.isError).toBe(true);
  return res;
}

/** Who changed what and how, straight from the history table. */
async function history(entityIds: string[]) {
  const sql = postgres(TEST_DB, { max: 1 });
  try {
    const rows = await sql`
      select g.entity_type, g.action, g.via, a.handle
      from activity_log g join actors a on a.id = g.actor_id
      where g.entity_id in ${sql(entityIds)} order by g.id`;
    return rows.map((r) => ({ ...r }));
  } finally {
    await sql.end();
  }
}

/** A raw tools/call, as a 2026-07-28 client sends it, for checks the client library would stop early. */
function rawCall(request: APIRequestContext, name: string, headers: Record<string, string> = {}) {
  const version = "2026-07-28";
  return request.post("/api/mcp", {
    headers: {
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": version,
      "mcp-method": "tools/call",
      "mcp-name": name,
      ...headers,
    },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: {},
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientInfo": { name: "raw-e2e", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    },
  });
}

async function setup(page: Page, baseURL: string | undefined, name = "MCP Bot") {
  const agent: Agent = await createAgent(page, name);
  return { agent, client: await connect(baseURL, agent.headers) };
}

test.describe("connecting", () => {
  test.beforeEach(() => {
    era = ERAS[0];
  });

  test("an agent connects with its key and sees the seventeen tools, described for agents", async ({ page, baseURL }) => {
    const { client } = await setup(page, baseURL);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOLS);
    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.description!.length, `${tool.name} needs a real description`).toBeGreaterThan(120);
      expect(tool.description, `${tool.name}: no em dashes`).not.toContain("\u2014");
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
    }
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    expect(readOnly).toEqual(["search", "list_tasks", "get_task", "get_doc", "get_inbox", "list_requests", "get_request"]);
  });

  test("no key, a wrong key and a revoked key can't connect", async ({ page, baseURL }) => {
    const agent = await createAgent(page, "Short Lived");
    await call(await connect(baseURL, agent.headers), "get_inbox");

    await expect(connect(baseURL)).rejects.toThrow(/401|unauthorized|API key/i);
    await expect(connect(baseURL, { authorization: "Bearer orc_nope_123" })).rejects.toThrow(/401|unauthorized|API key/i);

    await revokeAgent(page, agent.handle);
    await expect(connect(baseURL, agent.headers)).rejects.toThrow(/401|unauthorized|API key/i);
  });

  test("every tool refuses a missing key and a revoked key, and writes nothing", async ({ page, request }) => {
    const agent = await createAgent(page, "Revoked");
    expect((await rawCall(request, "get_inbox", agent.headers)).status()).toBe(200);
    await revokeAgent(page, agent.handle);

    const sql = postgres(TEST_DB, { max: 1 });
    try {
      const count = async () => (await sql`select count(*)::int as n from activity_log`)[0].n;
      const before = await count();
      for (const name of TOOLS) {
        for (const headers of [{}, agent.headers, { authorization: "Bearer orc_nope_123" }]) {
          const res = await rawCall(request, name, headers);
          expect(res.status(), name).toBe(401);
          expect(res.headers()["www-authenticate"]).toContain("Bearer");
          expect((await res.json()).error.message).toContain("API key");
        }
      }
      expect(await count()).toBe(before);
    } finally {
      await sql.end();
    }
  });

  test("the owner's browser session is not a key", async ({ page }) => {
    // page.request carries the signed-in owner's cookie.
    expect((await rawCall(page.request, "list_tasks")).status()).toBe(401);
  });

  test("a web page on another site is refused, and GET is not offered", async ({ page, request }) => {
    const agent = await createAgent(page, "Origin");
    const res = await rawCall(request, "get_inbox", { ...agent.headers, origin: "https://evil.example" });
    expect(res.status()).toBe(403);
    expect((await request.get("/api/mcp", { headers: agent.headers })).status()).toBe(405);
  });

  for (const kind of ERAS) {
    test(`a ${kind.name} gets the same server and tools`, async ({ page, baseURL }) => {
      era = kind;
      const { client } = await setup(page, baseURL);
      expect(client.getNegotiatedProtocolVersion()).toBe(kind.version);
      expect(client.getServerVersion()).toMatchObject({ name: "orchestra" });
      expect(client.getInstructions()).toContain("Orchestra");
      expect((await client.listTools()).tools.map((t) => t.name)).toEqual(TOOLS);
    });
  }
});

test.describe("MCP and REST stay in step", () => {
  test.beforeEach(() => {
    era = ERAS[0];
  });

  test("every tool stands for REST endpoints that exist, and every REST endpoint is a tool or left out on purpose", async ({ page, baseURL, request }) => {
    const { agent, client } = await setup(page, baseURL);
    const { endpoints } = await (await request.get("/api/v1", { headers: agent.headers })).json();
    const rest = Object.keys(endpoints);
    const { tools } = await client.listTools();

    const covered = new Set<string>();
    for (const tool of tools) {
      const stands = tool._meta?.["orchestra/rest"] as string[];
      expect(stands?.length, `${tool.name} names no REST endpoint`).toBeGreaterThan(0);
      for (const endpoint of stands) {
        expect(rest, `${tool.name} stands for an endpoint that is gone`).toContain(endpoint);
        covered.add(endpoint);
      }
    }
    for (const endpoint of REST_ONLY) {
      expect(rest, "REST_ONLY names an endpoint that is gone").toContain(endpoint);
      expect(covered.has(endpoint), `${endpoint} has a tool now, so take it out of REST_ONLY`).toBe(false);
    }
    const undecided = rest.filter((e) => !covered.has(e) && !REST_ONLY.includes(e));
    expect(undecided, "new REST endpoints need an MCP tool, or a line in REST_ONLY").toEqual([]);
  });

  test("a writing tool takes the same fields as the REST body it stands for", async ({ page, baseURL, request }) => {
    const { agent, client } = await setup(page, baseURL);
    const { endpoints } = await (await request.get("/api/v1", { headers: agent.headers })).json();
    const { tools } = await client.listTools();

    // The field a tool adds to say which task or mention, where REST has it in the URL.
    const inUrl: Record<string, string> = { update_task: "task", claim_task: "task", release_task: "task", add_comment: "task", ack_mention: "mention_id", withdraw_request: "request_id" };
    const writers = tools.filter((t) => !t.annotations?.readOnlyHint);
    expect(writers.map((t) => t.name)).toEqual(["create_task", "update_task", "claim_task", "release_task", "add_comment", "upsert_doc", "post_message", "ack_mention", "ask_owner", "withdraw_request"]);

    for (const tool of writers) {
      const [endpoint] = tool._meta!["orchestra/rest"] as string[];
      // "Body: { title, list_id?, status: seen or replied }" in the REST index gives title, list_id, status.
      const described = /Body: (?:any of )?\{([^}]*)\}/.exec(endpoints[endpoint]);
      const takesBody = !["claim_task", "release_task", "withdraw_request"].includes(tool.name);
      expect(described !== null, `${endpoint} should describe its body, if it has one`).toBe(takesBody);
      const restFields = described ? described[1].split(",").map((f) => f.trim().split(/[?:]/)[0].trim()) : [];
      const toolFields = Object.keys(tool.inputSchema.properties ?? {}).filter((f) => f !== inUrl[tool.name]);
      expect(toolFields.sort(), `${tool.name} and ${endpoint}`).toEqual(restFields.sort());
    }
  });

  test("a task made over MCP reads the same over REST, and the other way round", async ({ page, baseURL, request }) => {
    const { agent, client } = await setup(page, baseURL);
    const viaMcp = (await call(client, "create_task", { title: unique("Made over MCP"), priority: "high" })).task;
    const overRest = await (await request.get(`/api/v1/tasks/${viaMcp.number}`, { headers: agent.headers })).json();
    expect(overRest.task).toEqual(viaMcp);

    const made = await request.post("/api/v1/tasks", { headers: agent.headers, data: { title: unique("Made over REST") } });
    const viaRest = (await made.json()).task;
    expect((await call(client, "get_task", { task: String(viaRest.number) })).task).toEqual(viaRest);
  });
});

for (const kind of ERAS) {
  test.describe(`tools, ${kind.name}`, () => {
    test.beforeEach(() => {
      era = kind;
    });

    test("create_task adds a task and a subtask under the agent's name, via MCP", async ({ page, baseURL }) => {
      const { agent, client } = await setup(page, baseURL, "Task Maker");
      const listId = await createList(page, unique("MCP list"));
      const title = unique("Write the report");

      const { task } = await call(client, "create_task", { title, list_id: listId, priority: "urgent", due_date: "2030-01-15", notes_md: "From MCP" });
      expect(task).toMatchObject({ title, list_id: listId, status: "todo", priority: "urgent", due_date: "2030-01-15", notes_md: "From MCP", parent_id: null });
      expect(task.number).toEqual(expect.any(Number));

      const sub = (await call(client, "create_task", { title: "Gather numbers", parent_id: task.id })).task;
      expect(sub).toMatchObject({ parent_id: task.id, list_id: listId });

      expect(await history([task.id, sub.id])).toEqual([
        { entity_type: "task", action: "created", via: "mcp", handle: agent.handle },
        { entity_type: "task", action: "created", via: "mcp", handle: agent.handle },
      ]);

      // Tyler sees who did it, and how, on the task screen.
      await page.goto(`/tasks/${task.id}`);
      await expect(page.getByTestId("history")).toContainText("Task Maker");
      await expect(page.getByTestId("history")).toContainText("via MCP");

      const refused = await callError(client, "create_task", { title: "   " });
      expect(JSON.stringify(refused.content)).toMatch(/title/);
    });

    test("claim_task, list_tasks and release_task let agents share the work out", async ({ page, baseURL }) => {
      const { agent, client } = await setup(page, baseURL);
      const other = (await setup(page, baseURL)).client;
      const listId = await createList(page, unique("MCP claims"));
      const { task } = await call(client, "create_task", { title: unique("Shared out"), list_id: listId });
      const found = async (c: Client, claimed: string) => (await call(c, "list_tasks", { list_id: listId, claimed })).tasks.map((t: Json) => t.id);

      expect(await found(other, "none")).toEqual([task.id]);
      expect((await call(client, "claim_task", { task: `#${task.number}` })).task).toMatchObject({ status: "doing", claimed_by: { handle: agent.handle } });
      expect(await found(client, "me")).toEqual([task.id]);
      expect(await found(other, "me")).toEqual([]);
      expect(await found(other, "none")).toEqual([]);
      for (const name of ["claim_task", "release_task"]) {
        expect((await callError(other, name, { task: task.id })).structuredContent).toMatchObject({ error: { code: "conflict" } });
      }
      expect((await call(client, "release_task", { task: task.id })).task).toMatchObject({ status: "todo", claimed_by: null });
      expect((await history([task.id])).map((h) => [h.action, h.via, h.handle])).toEqual([
        ["created", "mcp", agent.handle],
        ["updated", "mcp", agent.handle],
        ["updated", "mcp", agent.handle],
      ]);
    });

    test("get_task reads a task by number, #number or id, with its subtasks and comments", async ({ page, baseURL }) => {
      const { agent, client } = await setup(page, baseURL);
      const { task } = await call(client, "create_task", { title: unique("Parent"), notes_md: "The notes" });
      const sub = (await call(client, "create_task", { title: "Child", parent_id: task.id })).task;
      await call(client, "add_comment", { task: task.id, body_md: "First comment" });

      for (const ref of [String(task.number), `#${task.number}`, task.id]) {
        const got = await call(client, "get_task", { task: ref });
        expect(got.task).toMatchObject({ id: task.id, notes_md: "The notes", subtask_count: 1 });
        expect(got.subtasks.map((s: Json) => s.id)).toEqual([sub.id]);
        expect(got.comments).toMatchObject([{ body_md: "First comment", author: { handle: agent.handle } }]);
      }

      const missing = await callError(client, "get_task", { task: "99999999" });
      expect(missing.structuredContent).toEqual({ error: { code: "not_found", message: "task not found" } });
    });

    test("update_task changes only what is sent, by number, under the agent's name", async ({ page, baseURL }) => {
      const { agent, client } = await setup(page, baseURL);
      const { task } = await call(client, "create_task", { title: unique("To update"), priority: "low", due_date: "2030-02-01", notes_md: "Keep me" });

      const doing = (await call(client, "update_task", { task: `#${task.number}`, status: "doing" })).task;
      expect(doing).toMatchObject({ id: task.id, status: "doing", priority: "low", due_date: "2030-02-01", notes_md: "Keep me", title: task.title });

      const cleared = (await call(client, "update_task", { task: task.id, priority: null, due_date: null, status: "done" })).task;
      expect(cleared).toMatchObject({ status: "done", priority: null, due_date: null, notes_md: "Keep me" });
      expect(cleared.completed_at).not.toBeNull();

      expect(await history([task.id])).toEqual([
        { entity_type: "task", action: "created", via: "mcp", handle: agent.handle },
        { entity_type: "task", action: "updated", via: "mcp", handle: agent.handle },
        { entity_type: "task", action: "updated", via: "mcp", handle: agent.handle },
      ]);

      await callError(client, "update_task", { task: String(task.number) }); // nothing to update
      await callError(client, "update_task", { task: String(task.number), status: "finished" });
      expect((await callError(client, "update_task", { task: "99999999", status: "done" })).structuredContent).toMatchObject({ error: { code: "not_found" } });
    });

    test("add_comment puts a comment on the task under the agent's name", async ({ page, baseURL }) => {
      const { agent, client } = await setup(page, baseURL, "Commenter");
      const { task } = await call(client, "create_task", { title: unique("To discuss") });

      const { comment } = await call(client, "add_comment", { task: String(task.number), body_md: "Done, see **the report**" });
      expect(comment).toMatchObject({ task_id: task.id, body_md: "Done, see **the report**", author: { handle: agent.handle, kind: "agent" } });
      expect(await history([comment.id])).toEqual([{ entity_type: "comment", action: "created", via: "mcp", handle: agent.handle }]);

      await page.goto(`/tasks/${task.id}`);
      await expect(page.getByTestId("comment").first()).toContainText("Commenter");

      await callError(client, "add_comment", { task: String(task.number), body_md: "" });
      expect((await callError(client, "add_comment", { task: "99999999", body_md: "Hello" })).structuredContent).toMatchObject({ error: { code: "not_found" } });
    });

    test("list_tasks filters by list, status, due date and level", async ({ page, baseURL }) => {
      const { client } = await setup(page, baseURL);
      const listId = await createList(page, unique("Filter list"));
      const make = async (args: Json) => (await call(client, "create_task", { list_id: listId, ...args })).task;
      const soon = await make({ title: "Due soon", due_date: "2030-03-01", priority: "low" });
      const later = await make({ title: "Due later", due_date: "2030-06-01", priority: "urgent", notes_md: "Long notes" });
      const done = await make({ title: "Finished", status: "done" });
      const child = await make({ title: "Child", parent_id: soon.id });
      const ids = async (args: Json) => (await call(client, "list_tasks", { list_id: listId, ...args })).tasks.map((t: Json) => t.id);

      // Most urgent first.
      expect(await ids({ top_level: true })).toEqual([later.id, soon.id, done.id]);
      expect((await ids({})).sort()).toEqual([soon.id, later.id, done.id, child.id].sort());
      expect(await ids({ status: ["done"] })).toEqual([done.id]);
      expect(await ids({ status: ["todo", "doing"], due_before: "2030-03-01" })).toEqual([soon.id]);
      expect(await ids({ parent_id: soon.id })).toEqual([child.id]);
      expect(await ids({ top_level: true, limit: 1 })).toEqual([later.id]);

      // Notes stay out of lists, to keep them short.
      const [first] = (await call(client, "list_tasks", { list_id: listId, top_level: true })).tasks;
      expect(first).toMatchObject({ id: later.id, has_notes: true, list_id: listId });
      expect(first).not.toHaveProperty("notes_md");

      await callError(client, "list_tasks", { status: ["finished"] });
    });

    test("search finds tasks, docs, comments and messages by their words", async ({ page, baseURL }) => {
      const { agent, client } = await setup(page, baseURL);
      const word = `zebra${Date.now().toString(36)}`;
      const { task } = await call(client, "create_task", { title: `Feed the ${word}`, notes_md: "At the zoo" });
      const inNotes = (await call(client, "create_task", { title: "Something else", notes_md: `Mentions the ${word} once` })).task;
      const { doc } = await call(client, "upsert_doc", { title: `All about the ${word}`, body_md: "Stripes." });
      const { comment } = await call(client, "add_comment", { task: String(inNotes.number), body_md: `The ${word} ate` });
      const { message } = await call(client, "post_message", { body_md: `Who has the ${word}?` });
      await call(client, "create_task", { title: "Unrelated" });

      const found = await call(client, "search", { query: word });
      expect(found).toMatchObject({ query: word, loosened_to: null, has_more: false, counts: { task: 2, doc: 1, comment: 1, message: 1 } });
      expect(found.results).toHaveLength(5);
      expect(found.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "task", number: task.number, id: task.id, title: task.title, status: "todo", snippet: "At the zoo", exact: false }),
          expect.objectContaining({ type: "task", id: inNotes.id, snippet: `Mentions the ${word} once` }),
          expect.objectContaining({ type: "doc", number: doc.number, id: doc.id, title: doc.title, list: null }),
          expect.objectContaining({
            type: "comment", id: comment.id, snippet: `The ${word} ate`,
            task: { id: inNotes.id, number: inNotes.number, title: "Something else" }, author: expect.objectContaining({ handle: agent.handle }),
          }),
          expect.objectContaining({ type: "message", id: message.id, snippet: `Who has the ${word}?`, author: expect.objectContaining({ handle: agent.handle }) }),
        ]),
      );
      // Positions and web links are for screens, not for agents.
      for (const key of ["snippet_marks", "url", "rank"]) expect(found.results[0]).not.toHaveProperty(key);

      // The same filters as the REST endpoint.
      expect((await call(client, "search", { query: word, type: ["doc", "message"] })).results.map((r: Json) => r.id).sort()).toEqual([doc.id, message.id].sort());
      expect((await call(client, "search", { query: `${word} -zoo`, type: ["task", "doc"] })).results.map((r: Json) => r.id).sort()).toEqual([inNotes.id, doc.id].sort());
      await call(client, "update_task", { task: String(task.number), status: "done" });
      expect((await call(client, "search", { query: word, type: ["task"] })).results.map((r: Json) => r.id)).toEqual([inNotes.id]);
      expect((await call(client, "search", { query: word, type: ["task"], include_done: true })).results).toHaveLength(2);
      expect((await call(client, "search", { query: `#${task.number}` })).results[0]).toMatchObject({ id: task.id, exact: true });
      const paged = await call(client, "search", { query: word, limit: 2, offset: 2 });
      expect(paged.results).toHaveLength(2);
      expect(paged.has_more).toBe(false);

      expect((await call(client, "search", { query: `nothing${word}here` })).results).toEqual([]);
      await callError(client, "search", { query: "" });
      await callError(client, "search", { query: word, type: ["file"] });
    });

    test("upsert_doc creates a doc, then overwrites it by title, under the agent's name", async ({ page, baseURL }) => {
      const { agent, client } = await setup(page, baseURL);
      const title = unique("Agent Memory");

      const first = await call(client, "upsert_doc", { title, body_md: "Version one" });
      expect(first.created).toBe(true);
      expect(first.doc).toMatchObject({ title, body_md: "Version one" });

      const second = await call(client, "upsert_doc", { title: title.toUpperCase(), body_md: "Version two" });
      expect(second.created).toBe(false);
      expect(second.doc).toMatchObject({ id: first.doc.id, number: first.doc.number, body_md: "Version two" });

      expect(await history([first.doc.id])).toEqual([
        { entity_type: "doc", action: "created", via: "mcp", handle: agent.handle },
        { entity_type: "doc", action: "updated", via: "mcp", handle: agent.handle },
      ]);

      // The body is required, so a call that forgets it can't look like a save.
      await callError(client, "upsert_doc", { title });
      expect((await call(client, "get_doc", { title })).doc.body_md).toBe("Version two");
    });

    test("get_task and get_doc say what mentions them", async ({ page, baseURL }) => {
      const { client } = await setup(page, baseURL);
      const { task } = await call(client, "create_task", { title: unique("Linked task") });
      const { doc } = await call(client, "upsert_doc", { title: unique("Linked doc"), body_md: `Do #${task.number}` });
      await call(client, "add_comment", { task: String(task.number), body_md: `Read [[doc:${doc.number}]]` });

      const { backlinks: toTask } = await call(client, "get_task", { task: String(task.number) });
      expect(toTask).toEqual([{ type: "doc", id: doc.id, number: doc.number, title: doc.title }]);
      const { backlinks: toDoc } = await call(client, "get_doc", { doc: String(doc.number) });
      expect(toDoc).toEqual([{ type: "task", id: task.id, number: task.number, title: task.title }]);
      expect((await call(client, "get_doc", { title: doc.title })).backlinks).toEqual(toDoc);
    });

    test("get_doc reads a doc by number, id or title", async ({ page, baseURL }) => {
      const { client } = await setup(page, baseURL);
      const title = unique("Runbook");
      const { doc } = await call(client, "upsert_doc", { title, body_md: "# Steps\n\n1. Read this." });

      for (const args of [{ doc: String(doc.number) }, { doc: doc.id }, { title }, { title: title.toLowerCase() }]) {
        expect((await call(client, "get_doc", args)).doc).toMatchObject({ id: doc.id, title, body_md: "# Steps\n\n1. Read this." });
      }

      expect((await callError(client, "get_doc", { title: `${title} that does not exist` })).structuredContent).toMatchObject({ error: { code: "not_found" } });
      expect((await callError(client, "get_doc", { doc: "99999999" })).structuredContent).toMatchObject({ error: { code: "not_found" } });
      expect((await callError(client, "get_doc", {})).structuredContent).toMatchObject({ error: { code: "invalid_request" } });
      expect((await callError(client, "get_doc", { doc: String(doc.number), title })).structuredContent).toMatchObject({ error: { code: "invalid_request" } });
    });

    test("ask_owner, list_requests, get_request and withdraw_request", async ({ page, baseURL }) => {
      const asker = await setup(page, baseURL);
      const other = await setup(page, baseURL);
      const { task } = await call(asker.client, "create_task", { title: unique("Paint the door") });
      const question = { kind: "decide", question: "Which color?", choices: ["Red", "Blue"], about_type: "task", about_id: String(task.number) };
      const { request } = await call(asker.client, "ask_owner", question);
      expect(request).toMatchObject({ status: "open", choices: ["Red", "Blue"], about: { type: "task", id: task.id, number: task.number } });
      expect((await callError(asker.client, "ask_owner", question)).structuredContent).toMatchObject({ error: { code: "conflict" } });

      expect((await call(asker.client, "list_requests")).requests).toEqual([request]);
      expect((await call(other.client, "list_requests")).requests).toEqual([]);
      expect((await call(other.client, "get_request", { request_id: request.id })).request).toEqual(request);

      expect((await callError(other.client, "withdraw_request", { request_id: request.id })).structuredContent).toMatchObject({ error: { code: "not_found" } });
      expect((await call(asker.client, "withdraw_request", { request_id: request.id })).request).toMatchObject({ status: "withdrawn" });
      expect(await history([request.id])).toEqual([
        { entity_type: "request", action: "created", via: "mcp", handle: asker.agent.handle },
        { entity_type: "request", action: "updated", via: "mcp", handle: asker.agent.handle },
      ]);
    });

    test("post_message, get_inbox and ack_mention carry a conversation between two agents", async ({ page, baseURL }) => {
      const asker = await setup(page, baseURL, "Asker");
      const helper = await setup(page, baseURL, "Helper");

      // post_message: the mention is created for the agent named.
      const question = (await call(asker.client, "post_message", { body_md: `@${helper.agent.handle} can you look at #12?` })).message;
      expect(question).toMatchObject({ author: { handle: asker.agent.handle }, reply_to_id: null });
      expect(question.mentions).toMatchObject([{ status: "pending", actor: { handle: helper.agent.handle } }]);

      // get_inbox: only the agent named sees it, and reading changes nothing.
      expect((await call(asker.client, "get_inbox")).mentions).toEqual([]);
      const [item, ...rest] = (await call(helper.client, "get_inbox")).mentions;
      expect(rest).toEqual([]);
      expect(item).toMatchObject({ status: "pending", reply_to: null, message: { id: question.id, body_md: question.body_md } });
      expect((await call(helper.client, "get_inbox")).mentions[0].status).toBe("pending");

      // ack_mention: seen keeps it in the inbox. Another agent can't touch it.
      const seen = (await call(helper.client, "ack_mention", { mention_id: item.id, status: "seen" })).mention;
      expect(seen).toMatchObject({ id: item.id, status: "seen", seen_at: expect.any(String) });
      expect((await call(helper.client, "get_inbox")).mentions).toHaveLength(1);
      expect((await callError(asker.client, "ack_mention", { mention_id: item.id, status: "replied" })).structuredContent).toMatchObject({ error: { code: "not_found" } });
      await callError(helper.client, "ack_mention", { mention_id: item.id, status: "pending" });

      // post_message with reply_to_id: closes the mention and reaches the asker.
      const answer = (await call(helper.client, "post_message", { body_md: `@${asker.agent.handle} looks fine`, reply_to_id: question.id })).message;
      expect(answer).toMatchObject({ reply_to_id: question.id, thread_id: question.id });
      expect((await call(helper.client, "get_inbox")).mentions).toEqual([]);
      expect((await call(helper.client, "get_inbox", { status: ["replied"] })).mentions).toMatchObject([{ id: item.id, status: "replied" }]);

      const [back] = (await call(asker.client, "get_inbox")).mentions;
      expect(back).toMatchObject({ message: { id: answer.id }, reply_to: { id: question.id } });

      // ack_mention: replied closes one that needs no answer.
      expect((await call(asker.client, "ack_mention", { mention_id: back.id, status: "replied" })).mention.status).toBe("replied");
      expect((await call(asker.client, "get_inbox")).mentions).toEqual([]);

      expect(await history([question.id, item.id, answer.id, back.id])).toEqual([
        { entity_type: "message", action: "created", via: "mcp", handle: asker.agent.handle },
        { entity_type: "mention", action: "created", via: "mcp", handle: asker.agent.handle },
        { entity_type: "mention", action: "updated", via: "mcp", handle: helper.agent.handle },
        { entity_type: "message", action: "created", via: "mcp", handle: helper.agent.handle },
        { entity_type: "mention", action: "created", via: "mcp", handle: helper.agent.handle },
        { entity_type: "mention", action: "updated", via: "mcp", handle: helper.agent.handle },
        { entity_type: "mention", action: "updated", via: "mcp", handle: asker.agent.handle },
      ]);

      await callError(asker.client, "post_message", { body_md: "" });
      expect((await callError(asker.client, "post_message", { body_md: "Hi", reply_to_id: "00000000-0000-4000-8000-000000000000" })).structuredContent).toMatchObject({
        error: { code: "not_found" },
      });
      await callError(asker.client, "get_inbox", { status: ["unread"] });
    });
  });
}

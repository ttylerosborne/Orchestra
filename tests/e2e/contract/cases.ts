// One entry per endpoint. api-contract.spec.ts runs the same checks on each of them.
import { nyDate } from "../helpers";
import type { Cases } from "./harness";

const NO_SUCH_DATE = "2026-02-31";

export const cases: Cases = {
  "GET /api/v1": { call: () => ({}) },
  "GET /api/v1/openapi.json": { call: () => ({}) },
  "GET /api/v1/me": { call: () => ({}) },
  "GET /api/v1/actors": { call: () => ({}) },
  "GET /api/v1/today": {
    call: async (make) => {
      for (const extra of [{ due_date: nyDate(-1) }, { due_date: nyDate() }, { status: "doing" }, { status: "waiting" }]) {
        await make.task({ ...extra, priority: "urgent" });
      }
      await make.post("/api/v1/messages", { data: { body_md: "@tyler have a look" } });
      return {};
    },
  },
  "GET /api/v1/usage": { call: () => ({}) },
  "GET /api/v1/health": { call: () => ({}) },
  "GET /api/v1/errors": {
    call: () => ({ query: { from: "everyone", limit: "5" } }),
    invalid: [{ query: { from: "tyler" } }, { query: { cursor: "page 2" } }, { query: { limit: "201" } }],
  },

  "GET /api/v1/lists": {
    call: async (make) => {
      await make.list();
      return { query: { archived: "all" } };
    },
    invalid: [{ query: { archived: "maybe" } }, { query: { cursor: "page 2" } }],
  },
  "POST /api/v1/lists": {
    call: () => ({ data: { name: "Contract list", color: "teal" } }),
    invalid: [{ data: {} }, { data: { name: "x", color: "beige" } }, { data: { name: "  " } }, { data: { name: "x".repeat(121) } }],
    history: ["list created"],
  },
  "GET /api/v1/lists/:id": { call: async (make) => ({ id: (await make.list()).id }) },
  "PATCH /api/v1/lists/:id": {
    call: async (make) => ({ id: (await make.list()).id, data: { name: "Renamed", color: "blue", archived: true } }),
    invalid: [{ data: {} }, { data: { name: " " } }, { data: { color: "beige" } }, { data: { position: 1, after_id: null } }],
    history: ["list updated"],
  },

  "GET /api/v1/tasks": {
    call: async (make) => {
      const { id } = await make.list();
      await make.task({ list_id: id, status: "doing", priority: "high", due_date: "2026-12-24" });
      return { query: { list_id: id, status: "doing,waiting", priority: "high,none", due_before: "2026-12-24", top_level: "true", claimed: "none", sort: "manual", limit: "5" } };
    },
    invalid: [
      { query: { status: "someday" } },
      { query: { list_id: "inbox" } },
      { query: { priority: "asap" } },
      { query: { due: "someday" } },
      { query: { claimed: "gemini" } },
      { query: { sort: "random" } },
      { query: { deleted: "maybe" } },
      { query: { due_before: NO_SUCH_DATE } },
      { query: { limit: "0" } },
      { query: { limit: "501" } },
      { query: { cursor: "page 2" } },
    ],
  },
  "POST /api/v1/tasks": {
    call: async (make) => ({ data: { title: "Contract", list_id: (await make.list()).id, priority: "low", due_date: "2026-12-24" } }),
    invalid: [{ data: {} }, { data: { title: "x", status: "someday" } }, { data: { title: "x", due_date: NO_SUCH_DATE } }],
    history: ["task created"],
  },
  "GET /api/v1/tasks/:id": {
    call: async (make) => {
      const { id, number } = await make.task();
      await make.task({ parent_id: id });
      await make.task({ notes_md: `See #${number}` });
      return { id: number };
    },
  },
  "PATCH /api/v1/tasks/:id": {
    call: async (make) => ({ id: (await make.task()).id, data: { status: "done", due_date: "2026-12-24" } }),
    invalid: [{ data: {} }, { data: { priority: "asap" } }, { data: { due_date: NO_SUCH_DATE } }, { data: { position: 1, after_id: null } }, { data: { parent_id: "7" } }],
    history: ["task updated"],
  },
  "DELETE /api/v1/tasks/:id": {
    call: async (make) => {
      const { id } = await make.task();
      await make.task({ parent_id: id });
      return { id };
    },
    history: ["task deleted", "task deleted"],
  },
  "POST /api/v1/tasks/:id/restore": {
    call: async (make) => {
      const { id } = await make.task();
      await make.request.delete(`/api/v1/tasks/${id}`, { headers: make.setup.headers });
      return { id };
    },
    history: ["task updated"],
  },
  "POST /api/v1/tasks/:id/claim": { call: async (make) => ({ id: (await make.task()).number }), history: ["task updated"] },
  "POST /api/v1/tasks/:id/release": {
    call: async (make) => {
      const { id } = await make.task();
      await make.post(`/api/v1/tasks/${id}/claim`, {}, make.caller); // only the agent that has it can release it
      return { id };
    },
    history: ["task updated"],
  },
  "GET /api/v1/tasks/:id/comments": {
    call: async (make) => {
      const { id } = await make.task();
      await make.post(`/api/v1/tasks/${id}/comments`, { data: { body_md: "Hello" } });
      return { id, query: { limit: "5" } };
    },
    invalid: [{ query: { limit: "0" } }, { query: { cursor: "page 2" } }],
  },
  "POST /api/v1/tasks/:id/comments": {
    call: async (make) => ({ id: (await make.task()).number, data: { body_md: "Hello" } }),
    invalid: [{ data: {} }, { data: { body_md: " " } }],
    history: ["comment created"],
  },
  "GET /api/v1/tasks/:id/activity": {
    call: async (make) => ({ id: (await make.task()).id, query: { limit: "5" } }),
    invalid: [{ query: { limit: "201" } }, { query: { cursor: "page 2" } }],
  },

  "GET /api/v1/tasks/:id/files": {
    call: async (make) => ({ id: (await make.file()).owner_id, query: { limit: "5" } }),
    invalid: [{ query: { limit: "501" } }, { query: { cursor: "page 2" } }],
  },
  "POST /api/v1/tasks/:id/files": {
    call: async (make) => ({ id: (await make.task()).id, file: { name: "note.txt", buffer: Buffer.from("hello") } }),
    invalid: [{ file: undefined }, { file: { name: "empty.txt", buffer: Buffer.alloc(0) } }],
    history: ["attachment created"],
  },
  "POST /api/v1/tasks/:id/files/upload-url": {
    call: async (make) => ({ id: (await make.task()).id, data: { filename: "note.txt", size_bytes: 5 } }),
    invalid: [{ data: {} }, { data: { filename: "note.txt", size_bytes: 0 } }],
    history: [], // Nothing is attached until step 2.
  },
  "POST /api/v1/files": {
    call: async (make) => {
      const { id } = await make.task();
      const start = { data: { filename: "note.txt", size_bytes: 5 } };
      // The token only works for the agent that started the upload.
      const { upload, upload_token } = await make.post(`/api/v1/tasks/${id}/files/upload-url`, start, make.caller);
      await make.request.fetch(upload.url, { method: upload.method, headers: upload.headers, data: Buffer.from("hello") });
      return { data: { upload_token } };
    },
    invalid: [{ data: {} }, { data: { upload_token: "made-up" } }],
    history: ["attachment created"],
  },
  "GET /api/v1/files/:id": { call: async (make) => ({ id: (await make.file()).id }) },
  "GET /api/v1/files/:id/content": { call: async (make) => ({ id: (await make.file()).id }) },
  "DELETE /api/v1/files/:id": { call: async (make) => ({ id: (await make.file()).id }), history: ["attachment deleted"] },

  "GET /api/v1/docs": {
    call: async (make) => ({ query: { title: (await make.doc()).title, limit: "5" } }),
    invalid: [{ query: { limit: "0" } }, { query: { deleted: "maybe" } }, { query: { list_id: "shelf" } }, { query: { cursor: "page 2" } }],
  },
  "POST /api/v1/docs": {
    call: () => ({ data: { title: "Contract", body_md: "# Hi" } }),
    invalid: [{ data: {} }, { data: { title: "x", list_id: "shelf" } }],
    history: ["doc created"],
  },
  "PUT /api/v1/docs": {
    call: async (make) => ({ data: { title: (await make.doc()).title, body_md: "After" } }),
    status: 200, // 201 when the title is new, which docs-api.spec.ts covers.
    invalid: [{ data: { title: "No body" } }],
    history: ["doc updated"],
  },
  "GET /api/v1/docs/:id": {
    call: async (make) => {
      const { number } = await make.doc();
      await make.task({ notes_md: `See [[doc:${number}]]` });
      return { id: number };
    },
  },
  "PATCH /api/v1/docs/:id": {
    call: async (make) => ({ id: (await make.doc()).id, data: { body_md: "After" } }),
    invalid: [{ data: {} }, { data: { title: "" } }],
    history: ["doc updated"],
  },
  "PUT /api/v1/docs/:id/body": {
    call: async (make) => ({ id: (await make.doc()).id, data: { body_md: "After" } }),
    invalid: [{ data: {} }, { data: { body_md: "x", base_hash: "latest" } }, { data: { body_md: "x", edit_id: "last" } }],
    history: ["doc updated"],
  },
  "DELETE /api/v1/docs/:id": { call: async (make) => ({ id: (await make.doc()).id }), history: ["doc deleted"] },
  "POST /api/v1/docs/:id/restore": {
    call: async (make) => {
      const { id } = await make.doc();
      await make.request.delete(`/api/v1/docs/${id}`, { headers: make.setup.headers });
      return { id };
    },
    history: ["doc updated"],
  },
  "GET /api/v1/docs/:id/files": {
    call: async (make) => ({ id: (await make.file("doc")).owner_id, query: { limit: "5" } }),
    invalid: [{ query: { limit: "501" } }, { query: { cursor: "page 2" } }],
  },
  "POST /api/v1/docs/:id/files": {
    call: async (make) => ({ id: (await make.doc()).id, file: { name: "note.txt", buffer: Buffer.from("hello") } }),
    invalid: [{ file: undefined }, { file: { name: "empty.txt", buffer: Buffer.alloc(0) } }],
    history: ["attachment created"],
  },
  "POST /api/v1/docs/:id/files/upload-url": {
    call: async (make) => ({ id: (await make.doc()).id, data: { filename: "note.txt", size_bytes: 5 } }),
    invalid: [{ data: {} }, { data: { filename: "note.txt", size_bytes: 0 } }],
    history: [], // Nothing is attached until step 2.
  },
  "GET /api/v1/docs/:id/activity": {
    call: async (make) => ({ id: (await make.doc()).id, query: { limit: "5" } }),
    invalid: [{ query: { limit: "101" } }, { query: { cursor: "page 2" } }],
  },

  "GET /api/v1/changes": {
    call: async (make) => {
      const res = await make.request.get("/api/v1/changes?since=latest", { headers: make.setup.headers });
      const { cursor } = await res.json();
      const { id } = await make.task();
      await make.post(`/api/v1/tasks/${id}/comments`, { data: { body_md: "Hello" } });
      const gone = await make.task();
      await make.request.delete(`/api/v1/tasks/${gone.id}`, { headers: make.setup.headers });
      await make.list();
      await make.file();
      await make.doc();
      await make.mention();
      await make.ask(make.setup);
      return { query: { since: cursor, types: "list,task,comment,attachment,doc,message,request", limit: "50" } };
    },
    invalid: [{ query: { since: "yesterday" } }, { query: { types: "task,person" } }, { query: { limit: "501" } }],
  },

  "GET /api/v1/messages": {
    call: async (make) => {
      const first = await make.mention();
      await make.mention();
      return { query: { after: first.id, limit: "5" } };
    },
    invalid: [{ query: { limit: "201" } }, { query: { before: "yesterday" } }],
  },
  "POST /api/v1/messages": {
    call: (make) => ({ data: { body_md: `Over to you, @${make.setup.handle}` } }),
    invalid: [{ data: {} }, { data: { body_md: " " } }, { data: { body_md: "x", reply_to_id: "that one" } }],
    history: ["message created", "mention created"],
  },
  "GET /api/v1/threads": {
    call: async (make) => {
      const { id } = await make.mention();
      await make.post("/api/v1/messages", { data: { body_md: "A reply", reply_to_id: id } });
      return { query: { limit: "5" } };
    },
    invalid: [
      { query: { limit: "51" } },
      { query: { before: "yesterday" } },
      { query: { before: "2026-02-30T00:00:00.000000Z_00000000-0000-4000-8000-000000000000" } },
      { query: { before: `2026-02-03T00:00:00.000000Z_${"-".repeat(36)}` } },
    ],
  },
  "GET /api/v1/inbox": {
    call: async (make) => {
      await make.mention();
      return { query: { status: "pending,seen", limit: "5" } };
    },
    invalid: [{ query: { status: "unread" } }, { query: { cursor: "page 2" } }, { query: { limit: "0" } }],
  },
  "PATCH /api/v1/inbox/:id": {
    call: async (make) => ({ id: (await make.mention()).mentions[0].id, data: { status: "seen" } }),
    invalid: [{ data: {} }, { data: { status: "pending" } }],
    history: ["mention updated"],
  },

  "GET /api/v1/requests": {
    call: async (make) => {
      await make.ask();
      return { query: { status: "open,answered", limit: "5" } };
    },
    invalid: [{ query: { status: "done" } }, { query: { from: "tyler" } }, { query: { cursor: "page 2" } }, { query: { limit: "201" } }],
  },
  "POST /api/v1/requests": {
    call: async (make) => ({ data: { kind: "decide", question: "Ship it?", choices: ["Ship", "Wait"], about_type: "task", about_id: (await make.task()).id } }),
    invalid: [
      { data: {} },
      { data: { kind: "decide", question: " ", about_type: "task", about_id: "1" } },
      { data: { kind: "decide", question: "Which?", choices: ["Only one"], about_type: "task", about_id: "1" } },
      { data: { kind: "decide", question: "Which?", choices: ["Yes", "yes"], about_type: "task", about_id: "1" } },
      { data: { kind: "answer", question: "What?", choices: ["This", "That"], about_type: "task", about_id: "1" } },
      { data: { kind: "decide", question: "About nothing?" } },
      { data: { kind: "decide", question: "Which?", about_type: "list", about_id: "1" } },
    ],
    history: ["request created"],
  },
  "GET /api/v1/requests/:id": { call: async (make) => ({ id: (await make.ask(make.setup)).id }) },
  "POST /api/v1/requests/:id/withdraw": { call: async (make) => ({ id: (await make.ask()).id }), history: ["request updated"] },

  "GET /api/v1/search": {
    call: async (make) => {
      const task = await make.task({ title: "Contract search heron", notes_md: "A heron by the pond", status: "doing" });
      await make.post(`/api/v1/tasks/${task.id}/comments`, { data: { body_md: "The heron again" } });
      return { query: { q: "heron", type: "task,comment", status: "doing", include_archived: "true", limit: "5" } };
    },
    invalid: [
      { query: {} },
      { query: { q: " " } },
      { query: { q: "heron", type: "file" } },
      { query: { q: "heron", status: "someday" } },
      { query: { q: "heron", list_id: "inbox" } },
      { query: { q: "heron", include_done: "yes" } },
      { query: { q: "heron", limit: "51" } },
      { query: { q: "heron", offset: "-1" } },
    ],
  },
};

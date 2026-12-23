import { expect, test } from "@playwright/test";
import { createAgent, createList, unique } from "./helpers";

type Entry = { action: string; via: string; actor: { handle: string }; changes: Record<string, { from: unknown; to: unknown }> };

test("an agent creates, reads, edits, deletes and restores a doc, and history has its name", async ({ page, request }) => {
  const listId = await createList(page, unique("Doc shelf"));
  const { handle, headers } = await createAgent(page, "Doc Bot");
  const title = unique("House rules");

  const created = await request.post("/api/v1/docs", { headers, data: { title, body_md: "# One\n\nBe **kind**", list_id: listId } });
  expect(created.status()).toBe(201);
  const { doc } = await created.json();
  expect(doc).toMatchObject({ title, body_md: "# One\n\nBe **kind**", list_id: listId, updated_by_actor: { handle, kind: "agent" } });

  // The uuid and the number both work.
  for (const ref of [doc.id, doc.number]) {
    const got = await request.get(`/api/v1/docs/${ref}`, { headers });
    expect(got.status()).toBe(200);
    expect((await got.json()).doc.id).toBe(doc.id);
  }

  // The list leaves the body out.
  const { docs } = await (await request.get(`/api/v1/docs?list_id=${listId}`, { headers })).json();
  expect(docs).toHaveLength(1);
  expect(docs[0]).toMatchObject({ id: doc.id, title, body_length: doc.body_md.length });
  expect(docs[0]).not.toHaveProperty("body_md");

  const patched = await request.patch(`/api/v1/docs/${doc.number}`, { headers, data: { body_md: "# Two", list_id: null } });
  expect(patched.status()).toBe(200);
  expect((await patched.json()).doc).toMatchObject({ title, body_md: "# Two", list_id: null });

  expect((await request.delete(`/api/v1/docs/${doc.id}`, { headers })).status()).toBe(204);
  expect((await request.get(`/api/v1/docs/${doc.id}`, { headers })).status()).toBe(404);
  expect((await request.patch(`/api/v1/docs/${doc.id}`, { headers, data: { title: "Ghost" } })).status()).toBe(404);
  const live = await (await request.get("/api/v1/docs", { headers })).json();
  expect(live.docs.map((d: { id: string }) => d.id)).not.toContain(doc.id);
  const deleted = await (await request.get("/api/v1/docs?deleted=true", { headers })).json();
  expect(deleted.docs.map((d: { id: string }) => d.id)).toContain(doc.id);

  const restored = await request.post(`/api/v1/docs/${doc.id}/restore`, { headers });
  expect(restored.status()).toBe(200);
  expect((await restored.json()).doc).toMatchObject({ body_md: "# Two", deleted_at: null });

  const { activity } = (await (await request.get(`/api/v1/docs/${doc.id}/activity`, { headers })).json()) as { activity: Entry[] };
  expect(activity.map((a) => a.action)).toEqual(["updated", "deleted", "updated", "created"]);
  expect(activity.every((a) => a.actor.handle === handle && a.via === "api")).toBe(true);
});

test("saving by title makes one doc, overwrites it, and the old body can be put back", async ({ page, request }) => {
  const one = await createAgent(page, "Memory Bot");
  const two = await createAgent(page, "Other Bot");
  const title = unique("Claude memory");

  const first = await request.put("/api/v1/docs", { headers: one.headers, data: { title, body_md: "Tyler likes tea" } });
  expect(first.status()).toBe(201);
  const { doc, created } = await first.json();
  expect(created).toBe(true);

  // Same title in capitals, from another agent, overwrites the same doc.
  const second = await request.put("/api/v1/docs", { headers: two.headers, data: { title: title.toUpperCase(), body_md: "Oops" } });
  expect(second.status()).toBe(200);
  expect(await second.json()).toMatchObject({ created: false, doc: { id: doc.id, title, body_md: "Oops", updated_by_actor: { handle: two.handle } } });

  // Saving the same thing again adds nothing to history.
  expect((await request.put("/api/v1/docs", { headers: one.headers, data: { title, body_md: "Oops" } })).status()).toBe(200);
  const { activity } = (await (await request.get(`/api/v1/docs/${doc.id}/activity`, { headers: one.headers })).json()) as { activity: Entry[] };
  expect(activity.map((a) => [a.action, a.actor.handle])).toEqual([
    ["updated", two.handle],
    ["created", one.handle],
  ]);

  // Undo the overwrite from history.
  expect(activity[0].changes.body_md).toEqual({ from: "Tyler likes tea", to: "Oops" });
  const undone = await request.patch(`/api/v1/docs/${doc.id}`, { headers: one.headers, data: { body_md: activity[0].changes.body_md.from } });
  expect((await undone.json()).doc.body_md).toBe("Tyler likes tea");

  // An agent can find its doc by title.
  const found = await (await request.get("/api/v1/docs", { headers: one.headers, params: { title: title.toLowerCase() } })).json();
  expect(found.docs.map((d: { id: string }) => d.id)).toEqual([doc.id]);
});

test("saving a new title many times at once still makes one doc", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Racer");
  const title = unique("Race");
  const saves = await Promise.all([1, 2, 3, 4, 5].map((n) => request.put("/api/v1/docs", { headers, data: { title, body_md: `v${n}` } })));
  expect(saves.map((r) => r.status()).sort()).toEqual([200, 200, 200, 200, 201]);
  const { docs } = await (await request.get("/api/v1/docs", { headers, params: { title } })).json();
  expect(docs).toHaveLength(1);
});

test("saving by title ignores deleted docs and won't guess between two", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Careful Bot");
  const title = unique("Plan");
  const save = () => request.put("/api/v1/docs", { headers, data: { title, body_md: "New plan" } });

  const old = (await (await request.post("/api/v1/docs", { headers, data: { title, body_md: "Old plan" } })).json()).doc;
  await request.delete(`/api/v1/docs/${old.id}`, { headers });
  expect((await save()).status()).toBe(201);

  // Now both are live with the same title.
  await request.post(`/api/v1/docs/${old.id}/restore`, { headers });
  const refused = await save();
  expect(refused.status()).toBe(400);
  expect((await refused.json()).error.message).toContain(`#${old.number}`);
  expect((await (await request.get(`/api/v1/docs/${old.id}`, { headers })).json()).doc.body_md).toBe("Old plan");
});

test("autosave folds one sitting into one history entry and refuses to overwrite a newer body", async ({ page, request }) => {
  const one = await createAgent(page, "Typing Bot");
  const two = await createAgent(page, "Butting-in Bot");
  const { doc } = await (await request.post("/api/v1/docs", { headers: one.headers, data: { title: unique("Draft"), body_md: "start" } })).json();
  const url = `/api/v1/docs/${doc.id}`;
  const save = async (headers: Record<string, string>, data: object) => {
    const res = await request.put(`${url}/body`, { headers, data });
    return { status: res.status(), ...(await res.json()) };
  };
  const bodyEdits = async () => {
    const { activity } = (await (await request.get(`${url}/activity`, { headers: one.headers })).json()) as { activity: Entry[] };
    return activity.filter((a) => a.action === "updated").map((a) => [a.actor.handle, a.changes.body_md.from, a.changes.body_md.to]);
  };

  const first = await save(one.headers, { body_md: "start a", base_hash: doc.body_hash });
  expect(first.status).toBe(200);
  const second = await save(one.headers, { body_md: "start ab", base_hash: first.doc.body_hash, edit_id: first.edit_id });
  expect(await bodyEdits()).toEqual([[one.handle, "start", "start ab"]]);

  // Another agent can't fold its change into someone else's entry.
  const other = await save(two.headers, { body_md: "other", base_hash: second.doc.body_hash, edit_id: second.edit_id });
  expect(await bodyEdits()).toEqual([
    [two.handle, "start ab", "other"],
    [one.handle, "start", "start ab"],
  ]);

  // A save based on the old body is refused, and changes nothing.
  const stale = await save(one.headers, { body_md: "start abc", base_hash: second.doc.body_hash, edit_id: second.edit_id });
  expect(stale.status).toBe(409);
  expect(stale.error.code).toBe("conflict");

  // Once something else has happened, an old edit_id starts a new entry.
  const later = await save(one.headers, { body_md: "mine", base_hash: other.doc.body_hash, edit_id: second.edit_id });
  expect(await bodyEdits()).toHaveLength(3);

  // Taking the change back out leaves no entry behind.
  await save(one.headers, { body_md: "other", base_hash: later.doc.body_hash, edit_id: later.edit_id });
  expect(await bodyEdits()).toHaveLength(2);
});

test("full-text search finds a doc by a word in its body", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Finder");
  const word = `zebra${Date.now().toString(36)}`;
  const { doc } = await (await request.post("/api/v1/docs", { headers, data: { title: "Animals", body_md: `About the ${word}` } })).json();
  const { docs } = await (await request.get(`/api/v1/docs?q=${word}`, { headers })).json();
  expect(docs.map((d: { id: string }) => d.id)).toEqual([doc.id]);
});

test("every docs endpoint turns away a missing or revoked key", async ({ page, request }) => {
  const { handle, headers } = await createAgent(page, "Revoked Bot");
  const { doc } = await (await request.post("/api/v1/docs", { headers, data: { title: unique("Locked") } })).json();
  const row = page.getByTestId("agent-row").filter({ hasText: `@${handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");

  const endpoints = [
    ["GET", "/api/v1/docs"],
    ["POST", "/api/v1/docs"],
    ["PUT", "/api/v1/docs"],
    ["GET", `/api/v1/docs/${doc.id}`],
    ["PATCH", `/api/v1/docs/${doc.id}`],
    ["DELETE", `/api/v1/docs/${doc.id}`],
    ["PUT", `/api/v1/docs/${doc.id}/body`],
    ["POST", `/api/v1/docs/${doc.id}/restore`],
    ["GET", `/api/v1/docs/${doc.id}/activity`],
  ];
  for (const [method, url] of endpoints) {
    expect((await request.fetch(url, { method })).status(), `${method} ${url} with no key`).toBe(401);
    expect((await request.fetch(url, { method, headers })).status(), `${method} ${url} with a revoked key`).toBe(401);
  }
});

test("docs reject bad input", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Strict Bot");
  const { doc } = await (await request.post("/api/v1/docs", { headers, data: { title: unique("Valid") } })).json();
  const noSuchList = "00000000-0000-4000-8000-000000000000";

  expect((await request.post("/api/v1/docs", { headers, data: { title: " " } })).status()).toBe(400);
  expect((await request.post("/api/v1/docs", { headers, data: { title: "x", list_id: noSuchList } })).status()).toBe(404);
  expect((await request.put("/api/v1/docs", { headers, data: { title: "No body" } })).status()).toBe(400);
  expect((await request.patch(`/api/v1/docs/${doc.id}`, { headers, data: {} })).status()).toBe(400);
  expect((await request.patch(`/api/v1/docs/${doc.id}`, { headers, data: { body_md: "x".repeat(200_001) } })).status()).toBe(400);
  expect((await request.get("/api/v1/docs?limit=0", { headers })).status()).toBe(400);
  for (const ref of ["999999", "not-a-doc", "9".repeat(40)]) {
    expect((await request.get(`/api/v1/docs/${ref}`, { headers })).status(), ref).toBe(404);
  }
});

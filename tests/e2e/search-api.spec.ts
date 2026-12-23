import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createAgent, createList, revokeAgent, unique } from "./helpers";

type Headers = { authorization: string };
type Result = {
  type: "task" | "doc" | "comment" | "message";
  id: string;
  title: string;
  snippet: string;
  snippet_marks: [number, number][];
  url: string;
  rank: number;
  exact: boolean;
  number: number | null;
  status: string | null;
  list: { id: string; name: string } | null;
  task: { id: string; number: number; title: string } | null;
  author: { handle: string } | null;
};
type Found = { query: string; loosened_to: string | null; results: Result[]; counts: Record<Result["type"], number>; has_more: boolean };

let n = 0;
/** A made-up word no other test uses, so each test sees only its own results in the shared database. */
function word(stem: string) {
  n += 1;
  return `${stem}${Date.now().toString(36)}${"abcdefghij"[n % 10]}x`;
}

async function search(request: APIRequestContext, headers: Headers, params: Record<string, string | number>): Promise<Found> {
  const res = await request.get("/api/v1/search", { headers, params });
  expect(res.status(), JSON.stringify(params)).toBe(200);
  return res.json();
}

function api(request: APIRequestContext, headers: Headers) {
  const send = async (url: string, data: unknown) => {
    const res = await request.post(url, { headers, data });
    expect(res.status(), url).toBe(201);
    return res.json();
  };
  return {
    task: async (data: Record<string, unknown>) => (await send("/api/v1/tasks", data)).task as { id: string; number: number },
    doc: async (data: Record<string, unknown>) => (await send("/api/v1/docs", data)).doc as { id: string; number: number },
    comment: async (taskId: string, body_md: string) => (await send(`/api/v1/tasks/${taskId}/comments`, { body_md })).comment as { id: string },
    message: async (body_md: string) => (await send("/api/v1/messages", { body_md })).message as { id: string },
  };
}

async function archiveList(page: Page, listId: string) {
  await page.goto(`/lists/${listId}`);
  await page.getByText("List options").click();
  await page.getByRole("button", { name: "Archive this list" }).click();
  await expect(page).toHaveURL(/\/lists$/);
}

const marked = (r: Result) => r.snippet_marks.map(([from, to]) => r.snippet.slice(from, to));
const ids = (f: Found) => f.results.map((r) => r.id);

test("a word that is only in a doc, a comment, a message or a task's notes is found in each", async ({ page, request }) => {
  const listName = unique("Search shelf");
  const listId = await createList(page, listName);
  const { handle, headers } = await createAgent(page, "Search Bot");
  const make = api(request, headers);
  const [inDoc, inComment, inMessage, inNotes] = [word("zebra"), word("quokka"), word("ocelot"), word("narwhal")];

  const task = await make.task({ title: "Plan the trip", list_id: listId, notes_md: `Pack a bag.\n\nAsk about the ${inNotes} tour.` });
  const doc = await make.doc({ title: "Animal facts", body_md: `# Stripes\n\nThe ${inDoc} has **stripes**.`, list_id: listId });
  const comment = await make.comment(task.id, `Saw a ${inComment} today`);
  const message = await make.message(`Has anyone met the ${inMessage}?`);

  const doc1 = await search(request, headers, { q: inDoc });
  expect(doc1.results).toHaveLength(1);
  expect(doc1.results[0]).toMatchObject({
    type: "doc", id: doc.id, title: "Animal facts", number: doc.number, url: `/docs/${doc.number}`,
    list: { id: listId, name: listName }, status: null, task: null, author: null, exact: false,
  });
  expect(marked(doc1.results[0])).toEqual([inDoc]);
  expect(doc1).toMatchObject({ query: inDoc, loosened_to: null, has_more: false, counts: { task: 0, doc: 1, comment: 0, message: 0 } });

  const comment1 = await search(request, headers, { q: inComment });
  expect(comment1.results).toHaveLength(1);
  expect(comment1.results[0]).toMatchObject({
    type: "comment", id: comment.id, title: "Comment on Plan the trip", url: `/tasks/${task.number}#comment-${comment.id}`,
    snippet: `Saw a ${inComment} today`, status: "todo", number: null,
    task: { id: task.id, number: task.number, title: "Plan the trip" }, list: { id: listId }, author: { handle },
  });
  expect(marked(comment1.results[0])).toEqual([inComment]);
  expect(comment1.counts).toEqual({ task: 0, doc: 0, comment: 1, message: 0 });

  const message1 = await search(request, headers, { q: inMessage });
  expect(message1.results).toHaveLength(1);
  expect(message1.results[0]).toMatchObject({
    type: "message", id: message.id, title: "Message from Search Bot", url: `/feed?message=${message.id}`,
    list: null, task: null, status: null, number: null, author: { handle },
  });
  expect(marked(message1.results[0])).toEqual([inMessage]);
  expect(message1.counts).toEqual({ task: 0, doc: 0, comment: 0, message: 1 });

  // A long text is cut down to the part around the match.
  const long = await make.doc({ title: "Long read", body_md: `${"Nothing to see in this sentence. ".repeat(40)}Then the ${inDoc} arrives. ${"Still nothing here. ".repeat(40)}` });
  const cut = (await search(request, headers, { q: inDoc })).results.find((r) => r.id === long.id)!;
  expect(cut.snippet.length).toBeLessThan(400);
  expect(cut.snippet).toContain(`Then the ${inDoc} arrives.`);
  expect(marked(cut)).toEqual([inDoc]);

  const task1 = await search(request, headers, { q: inNotes });
  expect(task1.results).toHaveLength(1);
  expect(task1.results[0]).toMatchObject({
    type: "task", id: task.id, title: "Plan the trip", number: task.number, url: `/tasks/${task.number}`, status: "todo", list: { id: listId },
  });
  // Line breaks in the notes become single spaces in the snippet.
  expect(task1.results[0].snippet).toBe(`Pack a bag. Ask about the ${inNotes} tour.`);
  expect(marked(task1.results[0])).toEqual([inNotes]);
});

test("deleted tasks and docs never show, and neither do comments on a deleted task", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Tidy Bot");
  const make = api(request, headers);
  const w = word("walrus");

  const kept = await make.task({ title: `Keep the ${w}` });
  const gone = await make.task({ title: `Drop the ${w}` });
  await make.comment(gone.id, `The ${w} left`);
  const doc = await make.doc({ title: `${w} notes` });
  expect((await search(request, headers, { q: w })).counts).toEqual({ task: 2, doc: 1, comment: 1, message: 0 });

  expect((await request.delete(`/api/v1/tasks/${gone.id}`, { headers })).status()).toBe(204);
  expect((await request.delete(`/api/v1/docs/${doc.id}`, { headers })).status()).toBe(204);

  // No flag brings deleted things back.
  const flags: Record<string, string>[] = [{}, { include_done: "true", include_archived: "true" }];
  for (const extra of flags) {
    const found = await search(request, headers, { q: w, ...extra });
    expect(ids(found)).toEqual([kept.id]);
    expect(found.counts).toEqual({ task: 1, doc: 0, comment: 0, message: 0 });
  }

  // A restored doc is found again.
  expect((await request.post(`/api/v1/docs/${doc.id}/restore`, { headers })).status()).toBe(200);
  expect(ids(await search(request, headers, { q: w, type: "doc" }))).toEqual([doc.id]);
});

test("done tasks and archived lists stay out until asked for", async ({ page, request }) => {
  const openList = await createList(page, unique("Open shelf"));
  const oldList = await createList(page, unique("Old shelf"));
  const { headers } = await createAgent(page, "Archive Bot");
  const make = api(request, headers);
  const w = word("heron");

  const open = await make.task({ title: `Feed the ${w}`, list_id: openList });
  const done = await make.task({ title: `Fed the ${w}`, list_id: openList, status: "done" });
  const doneComment = await make.comment(done.id, `${w} was hungry`);
  const shelved = await make.task({ title: `Old ${w} plan`, list_id: oldList });
  const shelvedDoc = await make.doc({ title: `Old ${w} doc`, list_id: oldList });
  const looseDoc = await make.doc({ title: `Loose ${w} doc` });
  await archiveList(page, oldList);

  const byDefault = await search(request, headers, { q: w });
  expect(ids(byDefault).sort()).toEqual([open.id, looseDoc.id].sort());
  expect(byDefault.counts).toEqual({ task: 1, doc: 1, comment: 0, message: 0 });

  const withDone = await search(request, headers, { q: w, include_done: "true" });
  expect(ids(withDone).sort()).toEqual([open.id, done.id, doneComment.id, looseDoc.id].sort());

  const withArchived = await search(request, headers, { q: w, include_archived: "true" });
  expect(ids(withArchived).sort()).toEqual([open.id, shelved.id, shelvedDoc.id, looseDoc.id].sort());

  const everything = await search(request, headers, { q: w, include_done: "true", include_archived: "true" });
  expect(everything.counts).toEqual({ task: 3, doc: 2, comment: 1, message: 0 });

  // Asking for a status by name is enough to see done tasks.
  expect(ids(await search(request, headers, { q: w, status: "done", type: "task" }))).toEqual([done.id]);
});

test("a task number goes straight to that task", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Number Bot");
  const make = api(request, headers);
  const task = await make.task({ title: "Renew the passport", notes_md: "Bring two photos", status: "done" });
  // Another task that only mentions the number in its notes.
  const other = await make.task({ title: "Follow up", notes_md: `See task ${task.number} first` });

  for (const q of [String(task.number), `#${task.number}`]) {
    const found = await search(request, headers, { q });
    expect(found.results[0], q).toMatchObject({
      type: "task", id: task.id, exact: true, title: "Renew the passport", snippet: "Bring two photos", url: `/tasks/${task.number}`, status: "done",
    });
    // The jump comes first, then ordinary matches, and the task itself is not listed twice.
    expect(ids(found)).toContain(other.id);
    expect(ids(found).filter((id) => id === task.id)).toHaveLength(1);
    expect(found.results.slice(1).every((r) => !r.exact)).toBe(true);
  }

  // Not when tasks are filtered out, and not for a deleted task.
  expect((await search(request, headers, { q: `#${task.number}`, type: "doc" })).results.some((r) => r.exact)).toBe(false);
  await request.delete(`/api/v1/tasks/${task.id}`, { headers });
  expect((await search(request, headers, { q: `#${task.number}` })).results.some((r) => r.exact)).toBe(false);
});

test("partial words, phrases and several words", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Typing Bot");
  const make = api(request, headers);
  const w = word("pelican");
  const near = await make.task({ title: `${w} budget meeting` });
  const far = await make.task({ title: `${w} meeting`, notes_md: "about the yearly budget" });

  // Still typing the word.
  expect(ids(await search(request, headers, { q: w.slice(0, -3) })).sort()).toEqual([near.id, far.id].sort());
  // Word forms match: meetings finds meeting.
  expect((await search(request, headers, { q: `${w} meetings` })).counts.task).toBe(2);
  // Every word has to be there.
  expect((await search(request, headers, { q: `${w} budget meeting` })).counts.task).toBe(2);
  expect((await search(request, headers, { q: `${w} budget giraffe` })).results).toEqual([]);
  // Quoted words have to be next to each other.
  expect(ids(await search(request, headers, { q: `${w} "budget meeting"` }))).toEqual([near.id]);
  // A minus word leaves results out. Minus words alone find nothing.
  expect(ids(await search(request, headers, { q: `${w} -yearly` }))).toEqual([near.id]);
  expect((await search(request, headers, { q: "-yearly" })).results).toEqual([]);
  // Only the last word is a prefix.
  expect((await search(request, headers, { q: `budg ${w}` })).results).toEqual([]);
  expect((await search(request, headers, { q: `${w} budg` })).counts.task).toBe(2);

  // "meeti" is past the stem "meet", so the search retries one letter shorter and says so.
  const loose = await search(request, headers, { q: `${w} meeti` });
  expect(loose).toMatchObject({ query: `${w} meeti`, loosened_to: `${w} meet`, counts: { task: 2 } });
  // A type filter with nothing in it doesn't change which query was used.
  expect(await search(request, headers, { q: `${w} meeti`, type: "doc" })).toMatchObject({
    loosened_to: `${w} meet`, results: [], counts: { task: 2, doc: 0 },
  });
  // When the shorter tries find nothing either, the answer is plainly empty.
  expect(await search(request, headers, { q: `${w} giraffes` })).toMatchObject({
    loosened_to: null, results: [], has_more: false, counts: { task: 0, doc: 0, comment: 0, message: 0 },
  });
});

test("a match in a title ranks above a match in the text", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Rank Bot");
  const make = api(request, headers);
  const w = word("osprey");
  const inNotes = await make.task({ title: "Bird list", notes_md: `Maybe an ${w}` });
  const inComment = await make.comment(inNotes.id, `Definitely an ${w}`);
  const inTitle = await make.doc({ title: `${w} sightings`, body_md: "None yet" });

  const found = await search(request, headers, { q: w });
  expect(found.results[0].id).toBe(inTitle.id);
  expect(ids(found).slice(1).sort()).toEqual([inNotes.id, inComment.id].sort());
  expect(found.results.map((r) => r.rank)).toEqual([...found.results.map((r) => r.rank)].sort((a, b) => b - a));
  // The match was in the title, so the snippet is the start of the body with nothing marked.
  expect(found.results[0]).toMatchObject({ snippet: "None yet", snippet_marks: [] });
});

test("filters by type, list and status, and pages through results", async ({ page, request }) => {
  const listA = await createList(page, unique("Shelf A"));
  const listB = await createList(page, unique("Shelf B"));
  const { headers } = await createAgent(page, "Filter Bot");
  const make = api(request, headers);
  const w = word("magpie");

  const a1 = await make.task({ title: `${w} one`, list_id: listA });
  const a2 = await make.task({ title: `${w} two`, list_id: listA, status: "doing" });
  const b1 = await make.task({ title: `${w} three`, list_id: listB });
  const a2Comment = await make.comment(a2.id, `${w} note`);
  const docA = await make.doc({ title: `${w} doc`, list_id: listA });
  const message = await make.message(`${w} hello`);
  const all = [a1.id, a2.id, b1.id, a2Comment.id, docA.id, message.id].sort();

  const everything = await search(request, headers, { q: w });
  expect(ids(everything).sort()).toEqual(all);
  const counts = { task: 3, doc: 1, comment: 1, message: 1 };
  expect(everything.counts).toEqual(counts);

  // Type narrows the results. The counts still cover every type, for tabs on a search screen.
  const docsOnly = await search(request, headers, { q: w, type: "doc" });
  expect(ids(docsOnly)).toEqual([docA.id]);
  expect(docsOnly.counts).toEqual(counts);
  expect(ids(await search(request, headers, { q: w, type: "comment,message" })).sort()).toEqual([a2Comment.id, message.id].sort());

  // A list covers its tasks, their comments and its docs. Messages belong to no list.
  const inA = await search(request, headers, { q: w, list_id: listA });
  expect(ids(inA).sort()).toEqual([a1.id, a2.id, a2Comment.id, docA.id].sort());
  expect(inA.counts).toEqual({ task: 2, doc: 1, comment: 1, message: 0 });

  // A status covers tasks and the comments on them. Docs and messages have none.
  const doing = await search(request, headers, { q: w, status: "doing" });
  expect(ids(doing).sort()).toEqual([a2.id, a2Comment.id].sort());
  expect(doing.counts).toEqual({ task: 1, doc: 0, comment: 1, message: 0 });
  expect(ids(await search(request, headers, { q: w, status: "todo,doing", list_id: listB }))).toEqual([b1.id]);

  // Pages don't overlap and together hold everything.
  const page1 = await search(request, headers, { q: w, limit: 4 });
  const page2 = await search(request, headers, { q: w, limit: 4, offset: 4 });
  expect(page1.results).toHaveLength(4);
  expect(page1.has_more).toBe(true);
  expect(page2.results).toHaveLength(2);
  expect(page2.has_more).toBe(false);
  expect([...ids(page1), ...ids(page2)].sort()).toEqual(all);
  expect(page2.counts).toEqual(counts);
});

test("odd input is only ever text", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Odd Bot");
  const make = api(request, headers);
  const w = word("gannet");
  const task = await make.task({ title: `${w} <b>bold</b>`, notes_md: `<script>alert(1)</script> ${w} & co` });

  // Characters that mean something to Postgres or to a browser.
  for (const q of ["'); drop table tasks; --", "a & | ! ( ) :* <->", "\\", "'", '"', '""', "%", "the", "!!!", "x'||'y", "🙂"]) {
    const found = await search(request, headers, { q });
    expect(Array.isArray(found.results), q).toBe(true);
  }
  // A word made only of common words matches nothing instead of everything.
  expect((await search(request, headers, { q: "the" })).results).toEqual([]);

  // The table is still there, and HTML comes back as plain text with positions, not as markup.
  const found = await search(request, headers, { q: `${w} co` });
  expect(ids(found)).toEqual([task.id]);
  expect(found.results[0].snippet).toBe(`<script>alert(1)</script> ${w} & co`);
  expect(marked(found.results[0])).toEqual([w, "co"]);
});

test("search turns away a missing or revoked key and rejects bad input", async ({ page, request }) => {
  const { handle, headers } = await createAgent(page, "Locked Bot");
  const url = "/api/v1/search?q=anything";
  expect((await request.get(url, { headers })).status()).toBe(200);

  for (const params of ["", "?q=", "?q=%20", `?q=${"x".repeat(201)}`, "?q=x&type=file", "?q=x&status=open", "?q=x&list_id=12", "?q=x&include_done=yes", "?q=x&limit=0", "?q=x&limit=51", "?q=x&offset=-1"]) {
    const res = await request.get(`/api/v1/search${params}`, { headers });
    expect(res.status(), params).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_request");
  }

  // The endpoint list tells agents that search exists.
  const index = await (await request.get("/api/v1", { headers })).json();
  expect(index.endpoints["GET /api/v1/search"]).toContain("q (required)");

  expect((await request.get(url)).status()).toBe(401);
  expect((await request.get(url, { headers: { authorization: "Bearer orc_nope_nope" } })).status()).toBe(401);
  await revokeAgent(page, handle);
  expect((await request.get(url, { headers })).status()).toBe(401);
});

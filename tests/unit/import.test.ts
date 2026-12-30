import { createHash } from "node:crypto";
import { describe, expect, it, test } from "vitest";
import { parseRefs, unlinkNumbers } from "@/lib/refs";
import type { Imported } from "@/lib/repo";
import type { Backup } from "../../scripts/import/backup";
import { closeFence, fieldText, MAX_COMMENT, splitText, toComments, toDue, toMarkdown, toStatus } from "../../scripts/import/convert";
import { choicesSchema, planImport, type Plan } from "../../scripts/import/plan";
import { hasSecrets, secretsIn } from "../../scripts/import/secrets";
import { fakeComment, fakeTask, HELPER, NEIGHBOR, SAM } from "../e2e/clickup-backup";

describe("statuses", () => {
  test.each([
    ["not started", "open", "todo", null],
    ["Scheduled", "unstarted", "todo", "Scheduled"],
    ["working", "custom", "doing", null],
    ["in review", "custom", "doing", "in review"],
    ["needs tyler", "custom", "waiting", "needs tyler"],
    ["Closed", "closed", "done", null],
    ["cancelled", "done", "done", "cancelled"],
    ["waiting", "done", "done", null], // finished is finished, whatever the name
  ])("%s (%s) becomes %s", (status, type, expected, note) => {
    expect(toStatus({ status, type })).toEqual({ status: expected, note, guessed: false });
  });

  it("goes by the kind of status when the name is new, and says so", () => {
    expect(toStatus({ status: "sprouting", type: "custom" })).toEqual({ status: "doing", note: "sprouting", guessed: true });
    expect(toStatus({ status: "constructor", type: "open" })).toEqual({ status: "todo", note: "constructor", guessed: true });
  });

  it("lets the choices file decide", () => {
    expect(toStatus({ status: "Sprouting", type: "custom" }, { sprouting: "waiting" })).toMatchObject({ status: "waiting", guessed: false });
  });
});

test("due dates are the owner's day, in summer and in winter, with the time only when there was one", () => {
  expect(toDue(Date.parse("2025-06-05T08:00:00Z"))).toEqual({ date: "2025-06-05", time: null });
  expect(toDue(Date.parse("2025-01-05T09:00:00Z"))).toEqual({ date: "2025-01-05", time: null });
  expect(toDue(Date.parse("2025-06-06T02:30:00Z"))).toEqual({ date: "2025-06-05", time: "10:30 PM" });
});

describe("rich text", () => {
  const nl = (attributes = {}) => ({ text: "\n", attributes });

  it("keeps bold, code and links, with the spaces outside the marks", () => {
    expect(
      toMarkdown([{ text: "Note: ", attributes: { bold: true } }, { text: "run " }, { text: "npm ci", attributes: { code: true } }, { text: " then " }, { text: "read this", attributes: { link: "https://example.com/a(b)" } }]),
    ).toBe("**Note:** run `npm ci` then [read this](<https://example.com/a(b)>)");
  });

  it("takes the style of a line from the break that ends it", () => {
    const list = (kind: string, indent?: number) => nl({ list: { list: kind }, ...(indent && { indent }) });
    expect(
      toMarkdown([
        { text: "Plan" }, nl({ header: 2 }), { text: "one" }, list("ordered"), { text: "a" }, list("bullet", 1), { text: "two" }, list("ordered"),
        { text: "did it" }, list("checked"), { text: "said so" }, nl({ blockquote: {} }), { text: "x = *1*", attributes: { bold: true } }, nl({ "code-block": { "code-block": "plain" } }), { text: "bye" },
      ]),
    ).toBe("## Plan\n\n1. one\n    - a\n2. two\n- [x] did it\n\n> said so\n```\nx = *1*\n```\nbye");
  });

  it("keeps a code block whole when it has backticks in it, and a list a list when it starts indented", () => {
    const code = nl({ "code-block": { "code-block": "plain" } });
    expect(toMarkdown([{ text: "```" }, code, { text: "#12" }, code])).toBe("````\n```\n#12\n````");
    const item = (indent: number) => nl({ list: { list: "bullet" }, indent });
    expect(toMarkdown([{ text: "a" }, item(1), { text: "b" }, item(3), { text: "c" }, item(0)])).toBe("- a\n    - b\n- c");
  });

  it("keeps line breaks between plain lines", () => {
    expect(toMarkdown([{ text: "a\nb\n\nc" }])).toBe("a  \nb\n\nc");
  });

  it("shows mentions, links and files", () => {
    expect(toMarkdown([{ type: "tag", text: "@Sam" }, { text: " see " }, { type: "task_mention", task_mention: { task_id: "g1" } }, { text: " " }, { type: "attachment", text: "bed.png" }])).toBe(
      "@Sam see https://app.clickup.com/t/g1 [file: bed.png]",
    );
  });
});

describe("custom fields", () => {
  const field = (type: string, value: unknown, options: object[] = []) => fieldText({ name: "F", type, value, type_config: { options } });
  test.each([
    ["a choice by position", field("drop_down", 1, [{ id: "a", name: "A", orderindex: 0 }, { id: "b", name: "B", orderindex: 1 }]), "B"],
    ["the first choice", field("drop_down", 0, [{ id: "a", name: "A", orderindex: 0 }]), "A"],
    ["a choice by id", field("drop_down", "b", [{ id: "b", name: "B", orderindex: 1 }]), "B"],
    ["labels", field("labels", ["x", "y"], [{ id: "x", label: "X" }, { id: "y", label: "Y" }]), "X, Y"],
    ["people", field("users", [SAM, HELPER]), "Sam Rivera, Helper Bot"],
    ["an unticked box", field("checkbox", "false"), null],
    ["zero", field("number", 0), "0"],
    ["nothing", field("text", undefined), null],
    ["a choice that is gone", field("drop_down", 7), undefined],
    ["something unknown", field("votes", { count: 3 }), undefined],
  ])("%s", (_, got, expected) => expect(got).toBe(expected));
});

describe("numbers that meant something else in ClickUp", () => {
  test.each(["Merged in #12.", "**#12** and #13", "- [[task:12]]\n- [[doc:#7]]", "Ask me@example.com about #12", "| a |\n|-|\n| #4 |"])("%s links to nothing", (text) => {
    expect(parseRefs(text)).not.toEqual([]);
    const out = unlinkNumbers(text);
    expect(parseRefs(out)).toEqual([]);
    expect(out.replaceAll("\u2060", "")).toBe(text);
  });

  test.each(["`#12`", "```\n#12\n```", "https://example.com/#12", "# 12", "[[doc:House rules]]"])("%s stays exactly as it was", (text) => {
    expect(unlinkNumbers(text)).toBe(text);
  });
});

test("closes a code block that was left open", () => {
  expect(closeFence("```js\nx")).toBe("```js\nx\n```");
  expect(closeFence("~~~\n```\n~~~")).toBe("~~~\n```\n~~~");
  expect(closeFence("plain")).toBe("plain");
  expect(closeFence("a <b>\n\n<!-- hidden")).toBe("a <b>\n\n<!-- hidden\n-->");
});

test.each(["- ```sh\n  npm ci\n  ```\n- done", "> ```\n> x\n> ```", "- ```\n  never closed", "<!-- a --> b", "    ```"])("leaves alone what ends by itself: %j", (text) => {
  expect(closeFence(text)).toBe(text);
  expect(parseRefs(`${text}\n\n- Waits for: #12`)).toEqual([{ type: "task", value: "12" }]);
});

test("a long comment that is split inside a code block stays code, and none of its numbers link", () => {
  for (const [before, after] of [["", ""], ["- ", ""], ["", "\n\nSee #7"]]) {
    const parts = toComments(unlinkNumbers(`${before}\`\`\`\n${"x = 1 #12\n".repeat(4500)}\`\`\`${after}`));
    expect(parts.length).toBeGreaterThan(2);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(MAX_COMMENT);
    expect(parts.flatMap(parseRefs)).toEqual([]);
    if (!before) expect(parts.every((p) => p.startsWith("```\n"))).toBe(true);
  }
});

test("splits long text without losing any or cutting a character in half", () => {
  const text = `${"a".repeat(70)}\n${"b".repeat(70)}\n${"🌱".repeat(80)}`;
  const parts = splitText(text, 101);
  expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(101);
  expect(parts.join("").replaceAll("\n", "")).toBe(text.replaceAll("\n", ""));
  expect(parts.every((p) => p.isWellFormed())).toBe(true);
});

describe("secrets", () => {
  // The same cases as the tests of scrub.py in the backup repo.
  test.each([
    ["password = abc123", "abc123"],
    ["| Password | s3cret |", "s3cret"],
    ["PW: xy7Q", "xy7Q"],
    [`key ghp_${"a".repeat(36)}`, `ghp_${"a".repeat(36)}`],
    ["card 4111 1111 1111 1111 ok", "4111 1111 1111 1111"],
    ["Password\nblue42horse", "blue42horse"],
    ["the password is Tr0ub4dor", "Tr0ub4dor"],
  ])("finds one in %s", (text, secret) => expect([...secretsIn(text)]).toContain(secret));

  test.each([
    "use a password manager",
    "Password: [removed, see password manager]",
    "at 1781879626967",
    "Rotate the app password for tyler@example.com",
    "spinning: fast",
  ])("finds none in %s", (text) => expect([...secretsIn(text)]).toEqual([]));

  it("reads text that was split into pieces, and skips ClickUp's own ids", () => {
    expect(hasSecrets({ comment: [{ text: "Password: ", attributes: { bold: true } }, { text: "beans4ever" }] })).toBe(true);
    expect(hasSecrets({ id: "4111111111111111", text: "pin: 4111111111111111" })).toBe(false);
  });

  it("reads the name of a custom field together with its value", () => {
    const field = (name: string, value: unknown) => ({ custom_fields: [{ name, type: "short_text", value }] });
    expect(hasSecrets(field("Password", "beans4ever"))).toBe(true);
    expect(hasSecrets(field("Door PIN:", 48213))).toBe(true);
    expect(hasSecrets(field("Password", "[removed, see password manager]"))).toBe(false);
    expect(hasSecrets(field("Agent/Owner", "Helper"))).toBe(false);
  });

  it("finds a login or key in a web address, and lets ordinary addresses and ids through", () => {
    expect(hasSecrets({ bookmark: { url: "https://bob:hunter22@example.com/" } })).toBe(true);
    expect(hasSecrets({ url: `https://example.com/ghp_${"a".repeat(36)}` })).toBe(true);
    expect(hasSecrets({ url: "https://app.clickup.com/t/86abc123", id: "123-45-6789", hash: "4111111111111111" })).toBe(false);
  });
});

describe("the plan", () => {
  const empty: Imported = { lists: [], tasks: [], comments: [], actors: [], own_lists: [] };
  const choices = choicesSchema.parse({ lists: { "900": { do: "import" } }, people: { "101": "me" } });
  const backup = (...tasks: object[]) =>
    ({
      manifest: { lists: [{ id: "900", name: "Garden", folder: null, tasks: tasks.length, comments: 0, replies: 0 }], failures: [] },
      lists: [{ id: "900", name: "Garden", tasks: tasks.map((t) => ({ ...t, date_created: 1, date_updated: 2 })) }],
    }) as unknown as Backup;

  it("survives tasks that are each other's parent", () => {
    const plan = planImport(backup(fakeTask("900", "a", "A", { parent: "b" }), fakeTask("900", "b", "B", { parent: "a" })), choices, empty, [1, 2]);
    expect(plan.tasks.create).toHaveLength(2);
    expect(plan.tasks.create.filter((t) => t.parent_id).length).toBeLessThanOrEqual(1);
  });

  it("puts a subtask of a task that isn't in the backup on its own, and says so", () => {
    const plan = planImport(backup(fakeTask("900", "a", "A", { parent: "gone" })), choices, empty, [1]);
    expect(plan.tasks.create[0]).toMatchObject({ parent_id: null });
    expect(plan.tasks.create[0].notes_md).toContain("Was under: a task that wasn't imported (https://app.clickup.com/t/gone)");
    expect([...plan.notes.keys()]).toContain("Its parent isn't imported, so this is a normal task");
  });

  it("makes an archived task done and keeps the status it had", () => {
    const plan = planImport(backup(fakeTask("900", "a", "A", { archived: true })), choices, empty, [1]);
    expect(plan.tasks.create[0].status).toBe("done");
    expect(plan.tasks.create[0].notes_md).toContain("- Status: not started\n- Archived: yes");
  });

  it("cuts off notes that are too long for the API, and says so", () => {
    const plan = planImport(backup(fakeTask("900", "a", "A", { markdown_description: "x".repeat(150_000) })), choices, empty, [1]);
    expect(plan.tasks.create[0].notes_md.length).toBeLessThanOrEqual(100_000);
    expect(plan.tasks.create[0].notes_md).toContain("[Open in ClickUp]");
    expect([...plan.notes.keys()]).toContain("Notes longer than Orchestra takes, so cut off");
  });

  describe("on a second run", () => {
    type Lists = Record<string, object[]>;
    const two = (lists: Lists) => {
      const all = Object.entries(lists).map(([id, tasks]) => ({ id, name: `List ${id}`, tasks }));
      return { manifest: { lists: all.map((l) => ({ ...l, folder: null, tasks: l.tasks.length, comments: 0, replies: 0 })), failures: [] }, lists: all } as unknown as Backup;
    };
    const pick = (more: object = {}, people: object = { "101": "me", "103": "other" }) =>
      choicesSchema.parse({ lists: { "900": { do: "import" }, "901": { do: "import" }, ...more }, people });
    const make = (id: string, more: object = {}) => ({ ...fakeTask("900", id, `Task ${id}`), date_created: 1, date_updated: 2, ...more });
    const md5 = (s: string) => createHash("md5").update(s).digest("hex");
    const first = (backup: Backup, c = pick()) => planImport(backup, c, empty, Array.from({ length: 20 }, (_, i) => i + 1));
    /** What Orchestra would hold after a first import. */
    const after = (plan: Plan, deleted: string[] = []): Imported => ({
      lists: plan.lists.create.map((l) => ({ ...l, edited: false })),
      tasks: plan.tasks.create.map((t) => ({ ...t, creator: t.by, edited: false, deleted: deleted.includes(t.source_id), has_own_subtasks: false })),
      comments: plan.comments.map((c) => ({ source_id: c.source_id, body_hash: md5(c.body_md) })),
      actors: [],
      own_lists: [],
    });
    const idOf = (now: Imported, id: string) => now.tasks.find((t) => t.source_id === id)!.id;

    it("doesn't move a task under one that was deleted in Orchestra", () => {
      const now = after(first(two({ "900": [make("d"), make("t")] })), ["d"]);
      const plan = planImport(two({ "900": [make("d"), make("t", { parent: "d" })] }), pick(), now, []);
      expect(plan.tasks.update).toEqual([]);
      expect(plan.notes.get("Moved in ClickUp under a task that was deleted in Orchestra, so left alone")).toEqual(["t: Task t"]);
    });

    it("doesn't make a task a subtask while it keeps subtasks of its own", () => {
      const now = after(first(two({ "900": [make("t"), make("s", { parent: "t" }), make("d")] })));
      const gone = planImport(two({ "900": [make("t", { parent: "d" }), make("d")] }), pick(), now, []);
      expect(gone.tasks.update).toEqual([]);
      expect([...gone.notes.keys()]).toContain("Became a subtask in ClickUp but has subtasks that stay in Orchestra, so left alone");
      // When the subtask comes along, both move.
      const along = planImport(two({ "900": [make("t", { parent: "d" }), make("s", { parent: "t" }), make("d")] }), pick(), now, []);
      expect(along.tasks.update.map((u) => u.task.parent_id)).toEqual([idOf(now, "d"), idOf(now, "d")]);
    });

    it("gives no number to a task that is left out, and doesn't link to it", () => {
      const now = after(first(two({ "900": [make("d"), make("t")] })), ["d"]);
      const next = two({ "900": [make("d"), make("t", { linked_tasks: [{ task_id: "t", link_id: "n" }] }), make("n", { parent: "d" }), make("m", { date_created: 5 })] });
      expect(planImport(next, pick(), now, []).tasks.create.map((t) => t.source_id)).toEqual(["m"]);
      const plan = planImport(next, pick(), now, [77]);
      expect(plan.tasks.create).toMatchObject([{ source_id: "m", number: 77 }]);
      expect(plan.tasks.update[0].task.notes_md).toContain('- Linked to: "Task n", which wasn\'t imported');
    });

    it("keeps subtasks and links of a task whose list is skipped from now on, or is gone from the backup", () => {
      const lists = { "901": [make("p")], "900": [make("s", { parent: "p" }), make("t", { linked_tasks: [{ task_id: "t", link_id: "p" }] })] };
      const now = after(first(two(lists)));
      const skipped = planImport(two(lists), pick({ "901": { do: "skip" } }), now, []);
      const gone = planImport(two({ ...lists, "901": [] }), pick(), now, []);
      for (const plan of [skipped, gone]) {
        expect(plan.tasks.update).toEqual([]);
        expect(plan.notes.get("Imported before but not in this import, so left alone")).toHaveLength(1);
      }
    });

    it("leaves a comment as it was when it became too long in ClickUp, and finishes one that broke off halfway", () => {
      const say = (text: string) => two({ "900": [make("t", { comments: [{ ...fakeComment("c", "2025-03-03T10:00:00Z", SAM, text), date: 5 }] })] });
      const long = "word ".repeat(9000);
      const edited = planImport(say(long), pick(), after(first(say("short"))), []);
      expect(edited.comments).toEqual([]);
      expect([...edited.notes.keys()]).toContain("Comments edited in ClickUp since the last import, so the first version stays");
      const half = after(first(say(long)));
      expect(half.comments).toHaveLength(3);
      half.comments.pop();
      expect(planImport(say(long), pick(), half, []).comments.map((c) => c.source_id)).toEqual(["c:3"]);
    });

    it("moves someone's tasks to their own handle when the choices file gives them one", () => {
      const backup = two({ "900": [make("t", { creator: NEIGHBOR, comments: [{ ...fakeComment("c", "2025-03-03T10:00:00Z", NEIGHBOR, "hi"), date: 5 }] })] });
      const now = after(first(backup));
      expect(now.tasks[0]).toMatchObject({ creator: "clickup", notes_md: expect.stringContaining("Created by: Pat Neighbor") });
      const plan = planImport(backup, pick({}, { "101": "me", "103": { handle: "pat", name: "Pat" } }), now, []);
      expect(plan.tasks.update).toMatchObject([{ by: "pat" }]);
      expect(plan.tasks.update[0].task.notes_md).not.toContain("Created by");
      expect(plan.comments).toEqual([]);
      expect([...plan.notes.keys()]).toContain("Comments whose author changed in the choices file, so they stay under the old one");
      expect([...plan.notes.keys()]).not.toContain("Comments edited in ClickUp since the last import, so the first version stays");
    });

    it("treats Tyler's own handle in the choices file as him", () => {
      const now = { ...after(first(two({ "900": [make("t")] }))), actors: [{ id: "1", handle: "sam", kind: "human" as const }] };
      const plan = planImport(two({ "900": [make("t")] }), pick({}, { "101": { handle: "sam", name: "Sam" } }), now, []);
      expect([plan.tasks.update, plan.people]).toEqual([[], []]);
    });
  });

  it("refuses a choices file with a typo in it", () => {
    expect(choicesSchema.safeParse({ lists: { "900": { do: "imprt" } }, people: {} }).success).toBe(false);
    expect(choicesSchema.safeParse({ lists: {}, people: {}, status: {} }).success).toBe(false);
    for (const handle of ["me", "clickup"]) expect(choicesSchema.safeParse({ lists: {}, people: { "1": { handle, name: "Mel" } } }).success).toBe(false);
  });

  it("stops when tasks couldn't be copied from ClickUp, unless told to go on, but not for a file", () => {
    const partial = backup(fakeTask("900", "a", "A"));
    partial.manifest.failures = [{ task: "b", error: "500" }, { name: "bed.png", error: "download failed: 404" }];
    expect(planImport(partial, choices, empty, []).blockers).toEqual([expect.stringMatching(/^1 tasks couldn't be copied from ClickUp \(b\)/)]);
    expect(planImport(partial, choices, empty, [], true).blockers).toEqual([]);
  });
});

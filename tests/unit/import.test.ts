import { describe, expect, it, test } from "vitest";
import { parseRefs, unlinkNumbers } from "@/lib/refs";
import type { Imported } from "@/lib/repo";
import type { Backup } from "../../scripts/import/backup";
import { closeFence, fieldText, splitText, toDue, toMarkdown, toStatus } from "../../scripts/import/convert";
import { choicesSchema, planImport } from "../../scripts/import/plan";
import { hasSecrets, secretsIn } from "../../scripts/import/secrets";
import { fakeTask, HELPER, SAM } from "../e2e/clickup-backup";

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

  it("refuses a choices file with a typo in it", () => {
    expect(choicesSchema.safeParse({ lists: { "900": { do: "imprt" } }, people: {} }).success).toBe(false);
    expect(choicesSchema.safeParse({ lists: {}, people: {}, status: {} }).success).toBe(false);
  });
});

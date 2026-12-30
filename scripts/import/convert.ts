// Turns ClickUp's values into Orchestra's. No database and no files, so all of it is easy to test.
import { OWNER_TZ, todayInOwnerTz } from "../../src/lib/dates";
import { openBlock, unlinkNumbers } from "../../src/lib/refs";
import type { Priority, Status } from "../../src/lib/schemas";
import { PRIORITIES } from "../../src/lib/schemas";
import type { ClickUpTask, Run } from "./backup";

export const MAX_NOTES = 100_000; // what the API takes
export const MAX_COMMENT = 20_000; // what the database takes

const BY_NAME: Record<string, Status> = {
  "not started": "todo",
  scheduled: "todo",
  "to do": "todo",
  backlog: "todo",
  planned: "todo",
  new: "todo",
  open: "todo",
  idle: "todo",
  working: "doing",
  "in progress": "doing",
  "in review": "doing",
  "needs tyler": "waiting",
  waiting: "waiting",
  "action required": "waiting",
  question: "waiting",
};
// These say no more than the Orchestra status does, so the notes don't repeat them.
const SAME = new Set(["not started", "to do", "open", "new", "working", "in progress", "waiting", "closed", "complete", "done"]);

export type StatusResult = { status: Status; note: string | null; guessed: boolean };

/** Finished is finished whatever it is called. After that the name decides, and then the kind of status. */
export function toStatus({ status, type }: ClickUpTask["status"], extra: Record<string, Status> = {}): StatusResult {
  const name = status.trim().toLowerCase();
  const note = SAME.has(name) ? null : status.trim();
  if (type === "closed" || type === "done") return { status: "done", note, guessed: false };
  const known = new Map(Object.entries({ ...BY_NAME, ...extra })).get(name);
  if (known) return { status: known, note, guessed: false };
  return { status: type === "custom" ? "doing" : "todo", note, guessed: true };
}

export const toPriority = (p: ClickUpTask["priority"]): Priority | null => PRIORITIES.find((x) => x === p?.priority.toLowerCase()) ?? null;

/** ClickUp puts a date without a time at 4 in the morning, the owner's time. */
export function toDue(ms: number): { date: string; time: string | null } {
  const at = new Date(ms);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: OWNER_TZ, hour: "numeric", minute: "2-digit" }).format(at).replace(/\s/g, " ");
  return { date: todayInOwnerTz(at), time: time === "4:00 AM" ? null : time };
}

/** Text Postgres can store, with line ends the way Orchestra writes them. */
export const clean = (s: string) => s.replace(/\r\n?/g, "\n").replaceAll("\0", "").toWellFormed();
export const oneLine = (s: string) => clean(s).replace(/\s+/g, " ").trim();

/** Closes a code block that was left open, or it would swallow whatever comes after. */
export function closeFence(markdown: string): string {
  const end = openBlock(markdown);
  return end ? `${markdown}\n${end}` : markdown;
}

const attr = (a: Record<string, unknown>, key: string): unknown => {
  const v = a[key];
  // Some block styles come as {"list": {"list": "bullet"}}, others as {"list": "bullet"}.
  return v && typeof v === "object" && key in v ? (v as Record<string, unknown>)[key] : v;
};
const field = (v: unknown, key: string): string | undefined => {
  const found = v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined;
  return typeof found === "string" || typeof found === "number" ? String(found) : undefined;
};

function inline(run: Run): string {
  const text = run.text ?? "";
  if (run.type && run.type !== "text") {
    const url = field(run.bookmark, "url") ?? field(run.link_mention, "url") ?? field(run.frame, "url");
    if (url) return url;
    const taskId = field(run.task_mention, "task_id");
    if (taskId) return `https://app.clickup.com/t/${taskId}`;
    if (run.type === "attachment" || run.type === "image") {
      const file = field(run.attachment, "title") ?? field(run.attachment, "name") ?? field(run.image, "name") ?? text;
      return `[file: ${file || "no name"}]`;
    }
    return text;
  }
  const a = run.attributes ?? {};
  const [, before, body, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  if (!body) return text;
  let out = body;
  if (a.code) out = body.includes("`") ? `\`\` ${body} \`\`` : `\`${body}\``;
  else {
    if (a.italic) out = `_${out}_`;
    if (a.bold) out = `**${out}**`;
    if (a.strike) out = `~~${out}~~`;
  }
  const link = typeof a.link === "string" ? a.link : field(a.link, "url");
  if (link && link !== body) out = `[${out}](${/[\s()]/.test(link) ? `<${link}>` : link})`;
  return before + out + after;
}

/** ClickUp's rich text to markdown. The style of a whole line (list, heading, quote) sits on the line break that ends it. */
export function toMarkdown(runs: Run[]): string {
  const lines: { text: string; raw: string; attrs: Record<string, unknown> }[] = [];
  let text = "";
  let raw = "";
  for (const run of runs) {
    const pieces = (run.text ?? "").split("\n");
    pieces.forEach((piece, i) => {
      if (i > 0) {
        lines.push({ text, raw, attrs: run.attributes ?? {} });
        text = raw = "";
      }
      if (piece || (run.type && pieces.length === 1)) {
        text += inline({ ...run, text: piece });
        raw += piece;
      }
    });
  }
  if (text) lines.push({ text, raw, attrs: {} });

  const out: string[] = [];
  let was = "";
  let inCode = false;
  let deepest = 0; // how far the next list item may be indented, because markdown reads anything further as code
  // Longer than any row of backticks in the text, so a code block can hold one.
  const fence = "`".repeat(Math.max(3, ...lines.flatMap((l) => l.raw.match(/`{3,}/g) ?? []).map((m) => m.length + 1)));
  const counts: number[] = [];
  for (const { text, raw, attrs } of lines) {
    const isCode = Boolean(attr(attrs, "code-block"));
    if (isCode !== inCode) out.push(fence);
    inCode = isCode;
    if (isCode) {
      out.push(raw);
      was = "code";
      continue;
    }
    const list = attr(attrs, "list");
    const depth = list ? Math.min(Number(attr(attrs, "indent") ?? 0) || 0, was === "list" ? deepest : 0) : 0;
    if (list) deepest = depth + 1;
    if (list !== "ordered") counts.length = Math.min(counts.length, depth);
    const pad = "    ".repeat(depth);
    let kind = "text";
    let line = text;
    if (list) {
      kind = "list";
      counts.length = Math.min(counts.length, depth + 1);
      if (list === "ordered") counts[depth] = (counts[depth] ?? 0) + 1;
      const mark = list === "ordered" ? `${counts[depth]}.` : list === "checked" ? "- [x]" : list === "unchecked" ? "- [ ]" : "-";
      line = `${pad}${mark} ${text}`;
    } else if (attr(attrs, "header")) {
      kind = "header";
      line = `${"#".repeat(Math.min(6, Number(attr(attrs, "header")) || 1))} ${text}`;
    } else if (attr(attrs, "blockquote")) {
      kind = "quote";
      line = `> ${text}`;
    }
    // A blank line where one kind of block meets another. Between two plain lines, two spaces keep the line break.
    if (out.length && was !== kind && was !== "code" && out.at(-1)) out.push("");
    else if (kind === "text" && was === "text" && text && out.at(-1)) out[out.length - 1] += "  ";
    out.push(line);
    was = kind;
  }
  if (inCode) out.push(fence);
  return out.join("\n");
}

type Option = { id?: unknown; name?: unknown; label?: unknown; orderindex?: unknown };

/** What a custom field says, as text. Null when it is empty, and undefined when this kind of field can't be shown. */
export function fieldText(f: ClickUpTask["custom_fields"][number]): string | null | undefined {
  const { value, type } = f;
  if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) return null;
  const options = (Array.isArray(f.type_config?.options) ? f.type_config.options : []) as Option[];
  const names = (key: string) => {
    const found = (Array.isArray(value) ? value : [value]).map((v) => field(v, key));
    return found.every((n) => n) ? found.join(", ") : undefined;
  };
  switch (type) {
    case "drop_down": {
      const option = options.find((o) => o.id === value) ?? options.find((o) => String(o.orderindex) === String(value));
      return option ? String(option.name) : undefined;
    }
    case "labels": {
      const labels = (value as unknown[]).map((v) => options.find((o) => o.id === v)?.label);
      return labels.every((l) => l) ? labels.join(", ") : undefined;
    }
    case "checkbox":
      return String(value) === "true" ? "yes" : null;
    case "date":
      return Number.isFinite(Number(value)) ? toDue(Number(value)).date : undefined;
    case "users":
      return names("username");
    case "tasks":
    case "list_relationship":
      return names("name");
    case "attachment":
      return names("title");
    case "location":
      return field(value, "formatted_address");
    case "manual_progress":
    case "automatic_progress":
      return field(value, "percent_complete") ?? field(value, "current");
    default:
      return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
  }
}

type CheckItems = ClickUpTask["checklists"][number]["items"];
const checkLines = (items: CheckItems, depth = 0): string[] =>
  items.flatMap((i) => [`${"  ".repeat(depth)}- [${i.resolved ? "x" : " "}] ${oneLine(i.name ?? "")}`, ...checkLines(i.children ?? [], depth + 1)]);

/** The notes someone wrote in ClickUp, with the checklists below them. */
export function toNotes(t: ClickUpTask): string {
  const body = clean(t.markdown_description || t.text_content || t.description || "").trim();
  const checklists = t.checklists.filter((c) => c.items.length).map((c) => `**${oneLine(c.name || "Checklist")}**\n\n${checkLines(c.items).join("\n")}`);
  return unlinkNumbers([body && closeFence(body), ...checklists].filter(Boolean).join("\n\n"));
}

/** Splits a text that is too long for one comment, at a line break if there is one near the end. */
export function splitText(text: string, max: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let at = rest.lastIndexOf("\n", max);
    if (at < max / 2) at = /[\uD800-\uDBFF]/.test(rest[max - 1]) ? max - 1 : max;
    parts.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).replace(/^\n+/, "");
  }
  return [...parts, rest].filter((p) => p.trim());
}

/** A text as comments that fit. A code block that is split goes on as code, and no part links to a number from ClickUp. */
export function toComments(text: string, max = MAX_COMMENT): string[] {
  for (let size = max - 100; ; size = Math.floor(size / 2)) {
    let open: string | null = null;
    const parts = splitText(text, size).map((part) => {
      const whole: string = open && /^[`~]/.test(open) ? `${open}\n${part}` : part;
      open = openBlock(whole);
      // Splitting can turn what was code into plain text, so this has to look at each part by itself.
      return unlinkNumbers(open ? `${whole}\n${open}` : whole);
    });
    if (size < 100 || parts.every((p) => p.length <= max)) return parts;
  }
}

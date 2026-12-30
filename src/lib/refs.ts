// References to tasks and docs in markdown: #12, [[task:12]], [[doc:7]] and [[doc:House rules]].
import type { Nodes, Parent, PhrasingContent, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

export type RefType = "task" | "doc";
/** The value is a number, or a doc's title in lowercase. */
export type Ref = { type: RefType; value: string };
export type RefTarget = { type: RefType; id: string; number: number; title: string };
/** What each reference points at, by refKey. One that is missing here points at nothing. */
export type RefMap = Record<string, RefTarget>;

export const refKey = (r: Ref) => `${r.type}:${r.value}`;

// In order: a whole URL, which is skipped so its #fragment doesn't count, then [[...]], then #12.
// A # counts only when it doesn't continue a word or path (repo#12, page/#12), and only with
// nothing but digits after it (#12px and #12.5 don't count). 500 is the longest a title can be.
const PATTERN = /(?:https?:\/\/|www\.)\S+|\[\[(task|doc):([^[\]\n]{1,500})\]\]|(?<![\w/#&=?%@.])#(\d{1,9})(?!\w|[./-]\w)/gi;

type Found = { ref: Ref; start: number; end: number; short: boolean };

/** References in a piece of plain text. Call it on text nodes only, never on raw markdown. */
function findRefs(text: string): Found[] {
  const found: Found[] = [];
  for (const m of text.matchAll(PATTERN)) {
    const [whole, type, inner, short] = m;
    let ref: Ref | null = null;
    if (short) ref = { type: "task", value: String(Number(short)) };
    else if (type) {
      const value = inner.trim().toLowerCase();
      const number = /^#?(\d{1,9})$/.exec(value);
      if (number) ref = { type: type.toLowerCase() as RefType, value: String(Number(number[1])) };
      else if (type.toLowerCase() === "doc" && value) ref = { type: "doc", value };
    }
    if (ref) found.push({ ref, start: m.index, end: m.index + whole.length, short: Boolean(short) });
  }
  return found;
}

// Code, raw HTML and link targets are not text nodes. Links are skipped because a link can't hold another one.
const isLink = (node: Nodes) => node.type === "link" || node.type === "linkReference";

/**
 * Whether the parser would take seconds. Its time grows with the square of a few things that ordinary text
 * never has thousands of in one place: nested lists and quotes, and *, _, ~, ] or === lines in one paragraph.
 * The weights are measured, in milliseconds. This itself takes one pass over the text.
 */
function isTooSlow(markdown: string): boolean {
  let cost = 0;
  let marks = 0;
  let underlines = 0;
  const endParagraph = () => {
    cost += marks ** 2 * 3e-5 + underlines ** 2 * 6e-5;
    marks = underlines = 0;
  };
  for (const line of markdown.split("\n")) {
    const [nesting] = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*/.exec(line)!;
    cost += nesting.replace(/[\s\d]/g, "").length ** 2 * 5e-4;
    if (!line.trim() || /^\s*(?:[-*+|]|\d+[.)]|#{1,6}\s)/.test(line)) endParagraph();
    if (/^[\s>]*=+\s*$/.test(line)) underlines++;
    marks += line.match(/\*+|_+|~+|\]/g)?.length ?? 0;
  }
  endParagraph();
  return cost > 300;
}

/**
 * What it takes to close a code block, HTML comment or HTML block that some markdown leaves open at its end, or null.
 * One inside a list or quote doesn't count, because it ends where the list or quote does.
 */
export function openBlock(markdown: string): string | null {
  if (!/`{3}|~{3}|<(?:!--|pre|script|style|textarea)/i.test(markdown) || isTooSlow(markdown)) return null;
  let last: RootContent | undefined;
  try {
    last = fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }).children.at(-1);
  } catch {
    return null;
  }
  if (!last?.position) return null;
  const source = markdown.slice(last.position.start.offset, last.position.end.offset);
  if (last.type === "html") {
    const tag = /^<(pre|script|style|textarea)\b/i.exec(source)?.[1];
    const end = tag ? `</${tag}>` : source.startsWith("<!--") ? "-->" : null;
    return end && !source.toLowerCase().includes(end.toLowerCase()) ? end : null;
  }
  const fence = last.type === "code" ? /^(?:`{3,}|~{3,})/.exec(source)?.[0] : undefined;
  if (!fence) return null; // an indented block has no fence and ends by itself
  const [, ...lines] = source.split("\n");
  const closing = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`);
  return lines.length && closing.test(lines.at(-1)!) ? null : fence;
}

/** Every reference in some markdown, once each, in order. Reads it the way <Markdown> does, so both agree. */
export function parseRefs(markdown: string): Ref[] {
  if (!markdown.includes("#") && !markdown.includes("[[")) return [];
  if (isTooSlow(markdown)) return [];
  let tree: Root;
  try {
    tree = fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  } catch {
    return []; // Thousands of nested quotes overflow the parser. That must not stop the text from being saved.
  }
  const refs = new Map<string, Ref>();
  const queue: Nodes[] = [tree];
  while (queue.length) {
    const node = queue.pop()!;
    if (node.type === "text") for (const { ref } of findRefs(node.value)) refs.set(refKey(ref), ref);
    else if ("children" in node && !isLink(node)) for (let i = node.children.length - 1; i >= 0; i--) queue.push(node.children[i]);
  }
  return [...refs.values()];
}

/**
 * For text that comes from another system, where #12 is something else than task 12 here. Puts an invisible character
 * (a word joiner) after the # so it reads the same but links to nothing. The same for [[task:12]] and [[doc:12]].
 */
export function unlinkNumbers(markdown: string): string {
  if ((!markdown.includes("#") && !markdown.includes("[[")) || isTooSlow(markdown)) return markdown;
  let tree: Root;
  try {
    // The step that turns bare email addresses into links is left out, because the text around them would lose its place.
    const extensions = gfmFromMarkdown().map((e) => ({ ...e, transforms: [] }));
    tree = fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [extensions] });
  } catch {
    return markdown; // parseRefs finds nothing in it either
  }
  const at: number[] = []; // where to put the invisible character
  const queue: Nodes[] = [tree];
  while (queue.length) {
    const node = queue.pop()!;
    if (node.type === "text" && node.position) {
      const start = node.position.start.offset!;
      const text = markdown.slice(start, node.position.end.offset!);
      for (const f of findRefs(text).filter((f) => /^\d+$/.test(f.ref.value))) {
        at.push(start + f.start + 1);
        // [[task:#12]] has a # of its own, which would count by itself once the brackets don't.
        if (!f.short && text.slice(f.start, f.end).includes("#")) at.push(start + text.indexOf("#", f.start) + 1);
      }
    } else if ("children" in node && !isLink(node)) queue.push(...node.children);
  }
  return at.sort((a, b) => b - a).reduce((text, i) => `${text.slice(0, i)}\u2060${text.slice(i)}`, markdown);
}

export const refHref = (t: Pick<RefTarget, "type" | "id">) => (t.type === "task" ? `/tasks/${t.id}` : `/docs/${t.id}`);

/** Remark plugin that turns references into links. One that points at nothing stays as it was typed. */
export function remarkRefs(targets: RefMap) {
  const link = (text: string): PhrasingContent[] => {
    const out: PhrasingContent[] = [];
    let at = 0;
    for (const { ref, start, end, short } of findRefs(text)) {
      const target = Object.hasOwn(targets, refKey(ref)) ? targets[refKey(ref)] : undefined;
      if (!target) continue;
      if (start > at) out.push({ type: "text", value: text.slice(at, start) });
      const label = target.type === "doc" ? target.title : short ? `#${target.number}` : `#${target.number} ${target.title}`;
      out.push({ type: "link", url: refHref(target), title: target.title, children: [{ type: "text", value: label }] });
      at = end;
    }
    if (at < text.length) out.push({ type: "text", value: text.slice(at) });
    return out;
  };
  // Without targets there is nothing to do, which also leaves text alone that is nested too deep for parseRefs.
  if (!Object.keys(targets).length) return () => () => {};
  const visit = (node: Parent) => {
    node.children = node.children.flatMap((child): RootContent[] => {
      if (child.type === "text") return link(child.value);
      if ("children" in child && !isLink(child)) visit(child);
      return [child];
    });
  };
  return () => (tree: Root) => visit(tree);
}

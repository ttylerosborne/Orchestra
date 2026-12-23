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

/** Every reference in some markdown, once each, in order. Reads it the way <Markdown> does, so both agree. */
export function parseRefs(markdown: string): Ref[] {
  if (!markdown.includes("#") && !markdown.includes("[[")) return [];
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
  const visit = (node: Parent) => {
    node.children = node.children.flatMap((child): RootContent[] => {
      if (child.type === "text") return link(child.value);
      if ("children" in child && !isLink(child)) visit(child);
      return [child];
    });
  };
  return () => (tree: Root) => visit(tree);
}

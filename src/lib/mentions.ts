import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes } from "mdast";

// Not after a word character, dot or similar, so email addresses don't count. After a slash only when
// it joins two mentions (@claude/@grok), so URLs don't count.
// Not before "/name", so package names like @scope/package don't either.
export const MENTION = /(?<![\w@.+-])(?<!(?<!@[\w-]+)\/)@([a-z0-9][a-z0-9_-]*)(?!\/\w)(?![\w-])/gi;

/** The text a reader sees as prose: code blocks, inline code, link targets and raw HTML are left out. */
export function proseParts(node: Nodes, out: string[] = []): string[] {
  if (node.type === "text") out.push(node.value);
  else if ("children" in node) for (const child of node.children) proseParts(child, out);
  return out;
}

/** "@grok-" or "@grok_" at the end of a phrase means @grok, unless that exact handle exists. */
export function knownHandle(typed: string, known: Set<string>): string | null {
  let handle = typed.toLowerCase();
  while (!known.has(handle) && /[-_]$/.test(handle)) handle = handle.slice(0, -1);
  return known.has(handle) ? handle : null;
}

/** The known handles mentioned as @handle in a markdown message, lowercase, once each, in order. */
export function parseMentions(markdown: string, knownHandles: Iterable<string>): string[] {
  if (!markdown.includes("@")) return [];
  const known = new Set(knownHandles);
  const found = new Set<string>();
  for (const text of proseParts(fromMarkdown(markdown))) {
    for (const match of text.matchAll(MENTION)) {
      const handle = knownHandle(match[1], known);
      if (handle) found.add(handle);
    }
  }
  return [...found];
}

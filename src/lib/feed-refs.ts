import type { Link, Nodes, PhrasingContent, Root, Text } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { knownHandle, MENTION } from "./mentions";

// "#12", but not "abc#12", "/#12" or "#12-b".
const TASK_REF = /(?<![\w#&/])#(\d{1,9})(?![\w-])/g;

/** Splits text into plain parts, highlighted mentions and links to tasks. */
function splitText(value: string, handles: Set<string>): PhrasingContent[] {
  const found: { start: number; end: number; node: PhrasingContent }[] = [];
  for (const m of value.matchAll(MENTION)) {
    const handle = knownHandle(m[1], handles);
    if (!handle) continue;
    const end = m.index + 1 + handle.length;
    found.push({
      start: m.index,
      end,
      node: {
        type: "emphasis",
        data: { hName: "span", hProperties: { className: ["mention"] } },
        children: [{ type: "text", value: value.slice(m.index, end) }],
      },
    });
  }
  for (const m of value.matchAll(TASK_REF)) {
    const link: Link = { type: "link", url: `/tasks/${m[1]}`, children: [{ type: "text", value: m[0] }] };
    found.push({ start: m.index, end: m.index + m[0].length, node: link });
  }
  found.sort((a, b) => a.start - b.start);

  const out: PhrasingContent[] = [];
  let at = 0;
  for (const f of found) {
    if (f.start > at) out.push({ type: "text", value: value.slice(at, f.start) });
    out.push(f.node);
    at = f.end;
  }
  if (at < value.length) out.push({ type: "text", value: value.slice(at) } satisfies Text);
  return out;
}

function walk(node: Nodes, handles: Set<string>) {
  if (!("children" in node) || node.type === "link" || node.type === "linkReference") return;
  const children: Nodes[] = [];
  for (const child of node.children) {
    if (child.type === "text") children.push(...splitText(child.value, handles));
    else {
      walk(child, handles);
      children.push(child);
    }
  }
  node.children = children as typeof node.children;
}

/** Remark plugin for feed messages: shows the given @handles as mentions and #12 as a link to task 12. */
export function remarkFeedRefs(handles: string[]) {
  const known = new Set(handles);
  return () => (tree: Root) => walk(tree, known);
}

// The feed turns these into links to that address, so a # inside one is not a task.
const BARE_URL = /(?:https?:\/\/|www\.)\S+/gi;

/** The task numbers a message names as #12, once each, in order. The same ones the feed shows as links to tasks. */
export function taskRefs(markdown: string): number[] {
  if (!markdown.includes("#")) return [];
  const found = new Set<number>();
  const visit = (node: Nodes) => {
    if (node.type === "link" || node.type === "linkReference") return;
    if (node.type === "text") for (const m of node.value.replace(BARE_URL, " ").matchAll(TASK_REF)) found.add(Number(m[1]));
    if ("children" in node) node.children.forEach(visit);
  };
  visit(fromMarkdown(markdown));
  return [...found];
}

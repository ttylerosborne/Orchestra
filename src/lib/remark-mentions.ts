import type { Nodes, PhrasingContent, Root, Text } from "mdast";
import { knownHandle, MENTION } from "./mentions";

/** Splits text into plain parts and highlighted mentions. */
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

/** Remark plugin for feed messages: shows the given @handles as mentions. */
export function remarkMentions(handles: string[]) {
  const known = new Set(handles);
  return () => (tree: Root) => walk(tree, known);
}

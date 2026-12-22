import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes } from "mdast";
import { describe, expect, it } from "vitest";
import { remarkFeedRefs } from "@/lib/feed-refs";

/** The message as text, with mentions as <@handle> and links as [text](url). */
function render(markdown: string): string {
  const tree = fromMarkdown(markdown);
  remarkFeedRefs(["grok", "claude"])()(tree);
  const show = (n: Nodes): string => {
    const inner = "children" in n ? n.children.map(show).join("") : "value" in n ? n.value : "";
    if (n.type === "link") return `[${inner}](${n.url})`;
    return n.type === "emphasis" && n.data ? `<${inner}>` : inner;
  };
  return show(tree);
}

describe("remarkFeedRefs", () => {
  it.each([
    ["mentions and task numbers", "@Grok see #12, then @claude.", "<@Grok> see [#12](/tasks/12), then <@claude>."],
    ["both inside bold", "**@grok #3**", "<@grok> [#3](/tasks/3)"],
    ["a trailing hyphen", "@grok- go", "<@grok>- go"],
  ])("marks %s", (_name, text, expected) => {
    expect(render(text)).toBe(expected);
  });

  it.each([
    ["handles that were not mentioned", "@nobody"],
    ["code", "`@grok #12`"],
    ["hex colors and other words", "#12ab and page#12 and ##12"],
  ])("leaves %s alone", (_name, text) => {
    expect(render(text)).toBe(text.replaceAll("`", ""));
  });

  it("does not put links inside links", () => {
    expect(render("[see #12](https://example.com)")).toBe("[see #12](https://example.com)");
  });
});

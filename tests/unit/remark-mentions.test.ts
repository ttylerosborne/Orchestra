import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes } from "mdast";
import { describe, expect, it } from "vitest";
import { remarkMentions } from "@/lib/remark-mentions";

/** The message as text, with mentions as <@handle> and links as [text](url). */
function render(markdown: string): string {
  const tree = fromMarkdown(markdown);
  remarkMentions(["grok", "claude"])()(tree);
  const show = (n: Nodes): string => {
    const inner = "children" in n ? n.children.map(show).join("") : "value" in n ? n.value : "";
    if (n.type === "link") return `[${inner}](${n.url})`;
    return n.type === "emphasis" && n.data ? `<${inner}>` : inner;
  };
  return show(tree);
}

describe("remarkMentions", () => {
  it.each([
    ["mentions", "@Grok see #12, then @claude.", "<@Grok> see #12, then <@claude>."],
    ["one inside bold", "**@grok #3**", "<@grok> #3"],
    ["a trailing hyphen", "@grok- go", "<@grok>- go"],
  ])("marks %s", (_name, text, expected) => {
    expect(render(text)).toBe(expected);
  });

  it.each([
    ["handles that were not mentioned", "@nobody"],
    ["code", "`@grok`"],
  ])("leaves %s alone", (_name, text) => {
    expect(render(text)).toBe(text.replaceAll("`", ""));
  });

  it("leaves links alone", () => {
    expect(render("[see @grok](https://example.com)")).toBe("[see @grok](https://example.com)");
  });
});

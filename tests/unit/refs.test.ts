import { describe, expect, it } from "vitest";
import { parseRefs, refKey } from "@/lib/refs";

const parse = (markdown: string) => parseRefs(markdown).map(refKey);

describe("parseRefs", () => {
  it.each([
    ["#12 mid sentence and before punctuation", "See #12, then (#7).", ["task:12", "task:7"]],
    ["#12 at the start of a line, which is not a heading without a space", "#12 is next", ["task:12"]],
    ["[[task:12]], also with a #", "[[task:12]] and [[task:#7]]", ["task:12", "task:7"]],
    ["a doc by number", "[[doc:7]] and [[doc:#8]]", ["doc:7", "doc:8"]],
    ["a doc by title, in any case, trimmed", "[[doc: House Rules ]] [[DOC:house rules]]", ["doc:house rules"]],
    ["a title with punctuation", "[[doc:Q&A: what's next?]]", ["doc:q&a: what's next?"]],
    ["one of each, in order", "#3 [[doc:3]] #3", ["task:3", "doc:3"]],
    ["inside bold, lists, quotes and tables", "**#1**\n\n- #2\n\n> #3\n\n|a|\n|-|\n|#4|", ["task:1", "task:2", "task:3", "task:4"]],
    ["a reference inside a heading's text", "## Follow up on #12", ["task:12"]],
    ["a range and a leading zero", "#12-#14, #007", ["task:12", "task:14", "task:7"]],
    ["inside a footnote", "Text[^1]\n\n[^1]: #12", ["task:12"]],
    ["a number too long to be one, as a title", "[[doc:12345678901234567890]]", ["doc:12345678901234567890"]],
    ["one after a URL", "https://example.com/#5 and #6", ["task:6"]],
  ])("finds %s", (_name, markdown, expected) => {
    expect(parse(markdown)).toEqual(expected);
  });

  it.each([
    ["markdown headings", "# 123\n\n## 45\n\n###### 6"],
    ["inline code", "`#12` and ``[[doc:Plan]]``"],
    ["fenced code", "```\n#12\n[[task:12]]\n```\n\n~~~css\ncolor: #123;\n~~~"],
    ["a fence that is never closed", "```\n#12"],
    ["indented code", "Look:\n\n    #12"],
    ["URLs with fragments", "https://example.com/page#12 https://example.com/#12 www.example.com/(#12)"],
    ["link targets and link text", "[docs](https://example.com/page#12) and [#12](https://example.com)"],
    ["angle bracket links", "<https://example.com/#12>"],
    ["references to other repos", "acme/app#12"],
    ["numbers that go on", "#12px #12.5 #12-inch #1234567890"],
    ["hex colors with letters", "#1a2b3c #fff"],
    ["a title that holds an email address, which shows as a link of its own", "[[doc:Ask me@example.com]]"],
    ["a title longer than any doc has", `[[doc:${"x".repeat(501)}]]`],
    ["raw HTML", '<a href="#12">x</a>'],
    ["empty and unknown brackets", "[[doc: ]] [[task:soon]] [[user:1]] [[12]]"],
    ["an escaped heading-like line with no number", "#hashtag"],
  ])("ignores %s", (_name, markdown) => {
    expect(parse(markdown)).toEqual([]);
  });

  it("survives markdown nested too deep to read", () => {
    expect(parse(`${">".repeat(20_000)} #1`)).toEqual([]);
  });

  it.each([
    ["prose", "Some **bold** and _quiet_ words, a [link](https://example.com) and more of the same.\n\n"],
    ["a checklist", "- [ ] **Call** the _plumber_ about [[doc:Leaks]] and #3\n"],
    ["numbered steps", "1. Do **this**, then `that`, see #3\n"],
    ["a table", "| **a** | _b_ | #3 |\n"],
    ["nested lists", "- one\n  - two\n    - three\n      > a *quote*\n\n"],
  ])("reads a long doc of %s to the end", (_name, line) => {
    expect(parse(`${line.repeat(Math.ceil(25_000 / line.length))}\n\nLast #12`)).toContain("task:12");
  });

  it.each([
    ["emphasis marks", "*a_"],
    ["nested bullets", "- "],
    ["nested numbers", "1. "],
    ["nested quotes", ">"],
    ["underlines", "a\n=\n"],
  ])("gives up quickly on 100 KB of %s, which would take the parser minutes", (_name, unit) => {
    const start = performance.now();
    expect(parse(`${unit.repeat(100_000 / unit.length)} #1`)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

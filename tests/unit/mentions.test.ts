import { describe, expect, it } from "vitest";
import { parseMentions } from "@/lib/mentions";

const HANDLES = ["claude", "grok", "tyler", "my-bot", "bot_"];
const parse = (text: string) => parseMentions(text, HANDLES);

describe("parseMentions", () => {
  it.each([
    ["at the start", "@grok can you check this?", ["grok"]],
    ["mid sentence and before punctuation", "Ask @claude, then @grok.", ["claude", "grok"]],
    ["in brackets and possessives", "(@grok) and @claude's notes", ["grok", "claude"]],
    ["in any case", "@Grok @GROK", ["grok"]],
    ["once each, in order", "@grok @claude @grok", ["grok", "claude"]],
    ["the owner too", "@tyler done", ["tyler"]],
    ["handles with a hyphen", "@my-bot go", ["my-bot"]],
    ["with a trailing hyphen", "@grok- take this", ["grok"]],
    ["an exact handle that ends in an underscore", "@bot_ go", ["bot_"]],
    ["inside bold, lists, quotes and link text", "**@grok**\n\n- @claude\n\n> [@tyler](https://example.com)", ["grok", "claude", "tyler"]],
    ["several joined by a slash", "@claude/@grok", ["claude", "grok"]],
  ])("finds a mention %s", (_name, text, expected) => {
    expect(parse(text)).toEqual(expected);
  });

  it.each([
    ["unknown handles", "@nobody hello"],
    ["longer words that start with a handle", "@grokking and @claude-code"],
    ["email addresses", "write to someone@grok.com or a.b@claude"],
    ["inline code", "run `@grok` and ``x ` @claude``"],
    ["fenced code", "```\n@grok\n```\n\n~~~js\n@claude\n~~~"],
    ["a fence that is never closed", "```\n@grok"],
    ["indented code", "Look:\n\n    @grok"],
    ["URLs", "https://example.com/@grok and [profile](https://example.com/@grok)"],
    ["package names", "npm i @claude/sdk"],
    ["text with no mention", "nothing here, just an @ sign"],
  ])("ignores %s", (_name, text) => {
    expect(parse(text)).toEqual([]);
  });
});

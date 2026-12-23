import { describe, expect, it } from "vitest";
import { searchUrl } from "@/lib/repo/search";
import { searchQuerySchema } from "@/lib/schemas";
import { addRecent, readRecent } from "@/lib/recent-searches";
import { buildTsQuery, loosenQuery, MARK_START as A, MARK_STOP as Z, readSnippet, splitSnippet, taskNumberIn } from "@/lib/search";

describe("buildTsQuery", () => {
  it("requires every word and lets the last one match as a prefix", () => {
    expect(buildTsQuery("weekly summ")).toBe("'weekly' & 'summ':*");
    expect(buildTsQuery("  one   two  three ")).toBe("'one' & 'two' & 'three':*");
  });

  it("keeps quoted words together, and a finished phrase is not a prefix", () => {
    expect(buildTsQuery('"weekly summary"')).toBe("'weekly summary'");
    expect(buildTsQuery('"weekly summary" dra')).toBe("'weekly summary' & 'dra':*");
  });

  it("treats a phrase that is still being typed as a prefix", () => {
    expect(buildTsQuery('budget "weekly sum')).toBe("'budget' & 'weekly sum':*");
  });

  it("turns anything that could break out of a quoted term into a space", () => {
    expect(buildTsQuery("don't")).toBe("'don t':*");
    expect(buildTsQuery("a\\'b")).toBe("'a b':*");
  });

  it("does not treat a single character as a prefix", () => {
    expect(buildTsQuery("w")).toBe("'w'");
    expect(buildTsQuery("plan b")).toBe("'plan' & 'b'");
    expect(buildTsQuery("plan bu")).toBe("'plan' & 'bu':*");
    expect(buildTsQuery("tab\there")).toBe("'tab' & 'here':*");
  });

  it("leaves out results with a minus word or a minus phrase", () => {
    expect(buildTsQuery("zebra -zoo")).toBe("'zebra' & !'zoo'");
    expect(buildTsQuery("-zoo zebra")).toBe("!'zoo' & 'zebra':*");
    expect(buildTsQuery('zebra -"petting zoo"')).toBe("'zebra' & !'petting zoo'");
  });

  it("does not search for minus words alone, and a dash inside or alone is only text", () => {
    expect(buildTsQuery("-zoo")).toBe("");
    expect(buildTsQuery("follow-up")).toBe("'follow-up':*");
    expect(buildTsQuery("zebra - --x")).toBe("'zebra' & '-' & '--x':*");
  });

  it("leaves query operators inside the quotes, where they are only text", () => {
    expect(buildTsQuery("cat & !dog | (x) :* <->")).toBe("'cat' & '&' & '!dog' & '|' & '(x)' & ':*' & '<->':*");
  });

  it("is empty for nothing, blank quotes and lone quote marks", () => {
    expect(buildTsQuery("")).toBe("");
    expect(buildTsQuery('   ""  \' ')).toBe("");
  });

  it("stops at twelve terms", () => {
    const many = Array.from({ length: 20 }, (_, i) => `w${i}`).join(" ");
    expect(buildTsQuery(many).split(" & ")).toHaveLength(12);
    expect(buildTsQuery(many).endsWith("'w11':*")).toBe(true);
  });
});

describe("taskNumberIn", () => {
  it("reads 12 and #12", () => {
    expect(taskNumberIn("12")).toBe(12);
    expect(taskNumberIn(" #12 ")).toBe(12);
  });

  it("ignores everything else", () => {
    for (const q of ["12a", "# 12", "task 12", "1.5", "-3", "", "#"]) expect(taskNumberIn(q), q).toBeNull();
  });
});

describe("loosenQuery", () => {
  it("drops the last letter of a long last word", () => {
    expect(loosenQuery("meeti")).toBe("meet");
    expect(loosenQuery("weekly runni")).toBe("weekly runn");
  });

  it("leaves short words, numbers and phrases alone", () => {
    expect(loosenQuery("meet")).toBeNull();
    expect(loosenQuery("task 12345")).toBeNull();
    expect(loosenQuery('"weekly meeti')).toBeNull();
    expect(loosenQuery('"weekly meeting"')).toBeNull();
  });

  it("still works after a finished phrase", () => {
    expect(loosenQuery('"weekly notes" meeti')).toBe('"weekly notes" meet');
  });
});

describe("readSnippet", () => {
  it("returns plain text and where the matches are", () => {
    const { text, marks } = readSnippet(`the ${A}zebra${Z} and the ${A}zebras${Z}`);
    expect(text).toBe("the zebra and the zebras");
    expect(marks.map(([from, to]) => text.slice(from, to))).toEqual(["zebra", "zebras"]);
  });

  it("makes line breaks single spaces without moving the marks", () => {
    const { text, marks } = readSnippet(`# Title\n\n  about\tthe ${A}zebra${Z}\n`);
    expect(text).toBe("# Title about the zebra");
    expect(marks).toEqual([[18, 23]]);
  });

  it("passes HTML through as text, for the client to show safely", () => {
    expect(readSnippet(`<img onerror=x> ${A}zebra${Z}`).text).toBe("<img onerror=x> zebra");
  });

  it("copes with no marks and with a mark that never closes", () => {
    expect(readSnippet("plain")).toEqual({ text: "plain", marks: [] });
    expect(readSnippet(`${A}open`)).toEqual({ text: "open", marks: [] });
    expect(readSnippet("")).toEqual({ text: "", marks: [] });
  });
});

describe("searchUrl", () => {
  it("links each kind of result to its screen", () => {
    const base = { id: "abc", number: null, task: null };
    expect(searchUrl({ ...base, type: "task", number: 12 })).toBe("/tasks/12");
    expect(searchUrl({ ...base, type: "doc", number: 3 })).toBe("/docs/3");
    expect(searchUrl({ ...base, type: "comment", task: { id: "t", number: 12, title: "x" } })).toBe("/tasks/12#comment-abc");
    expect(searchUrl({ ...base, type: "message" })).toBe("/feed?message=abc");
  });
});

describe("searchQuerySchema", () => {
  it("fills in the defaults", () => {
    expect(searchQuerySchema.parse({ q: " zebra " })).toEqual({ q: "zebra", include_done: false, include_archived: false, limit: 20, offset: 0 });
  });

  it("reads comma separated types and statuses", () => {
    const q = searchQuerySchema.parse({ q: "x", type: "task, doc", status: "todo,done", include_done: "true", limit: "5", offset: "10" });
    expect(q).toMatchObject({ type: ["task", "doc"], status: ["todo", "done"], include_done: true, limit: 5, offset: 10 });
  });

  it("rejects a missing query, unknown values and out of range numbers", () => {
    for (const bad of [{}, { q: "  " }, { q: "x".repeat(201) }, { q: "x", type: "file" }, { q: "x", type: "," }, { q: "x", status: "open" },
      { q: "x", list_id: "12" }, { q: "x", include_done: "yes" }, { q: "x", limit: "0" }, { q: "x", limit: "51" }, { q: "x", offset: "-1" }]) {
      expect(searchQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("splitSnippet", () => {
  it("cuts the text into plain and marked pieces, in order", () => {
    expect(splitSnippet("the zebra and zebras", [[4, 9], [14, 20]])).toEqual([
      { text: "the ", marked: false },
      { text: "zebra", marked: true },
      { text: " and ", marked: false },
      { text: "zebras", marked: true },
    ]);
  });

  it("returns the whole text when nothing is marked, and nothing for no text", () => {
    expect(splitSnippet("plain", [])).toEqual([{ text: "plain", marked: false }]);
    expect(splitSnippet("", [])).toEqual([]);
  });

  it("skips positions that overlap, run backwards or fall outside, and never loses text", () => {
    const parts = splitSnippet("abcdef", [[1, 3], [2, 4], [5, 4], [4, 99], [-1, 2]]);
    expect(parts).toEqual([
      { text: "a", marked: false },
      { text: "bc", marked: true },
      { text: "def", marked: false },
    ]);
    expect(parts.map((p) => p.text).join("")).toBe("abcdef");
  });
});

describe("recent searches", () => {
  it("puts the newest first and keeps eight", () => {
    let list: string[] = [];
    for (let i = 1; i <= 10; i++) list = addRecent(list, `search ${i}`);
    expect(list).toHaveLength(8);
    expect(list[0]).toBe("search 10");
    expect(list.at(-1)).toBe("search 3");
  });

  it("moves a repeated search to the top instead of listing it twice", () => {
    expect(addRecent(["budget", "zebra"], " Zebra ")).toEqual(["Zebra", "budget"]);
  });

  it("ignores an empty search and tidies spaces", () => {
    expect(addRecent(["budget"], "   ")).toEqual(["budget"]);
    expect(addRecent([], "weekly   summary")).toEqual(["weekly summary"]);
  });

  it("reads what it saved, and treats anything else in storage as empty", () => {
    expect(readRecent(JSON.stringify(["a", "b"]))).toEqual(["a", "b"]);
    for (const raw of [null, undefined, "", "not json", "{}", '"text"', "[1, null, \"\"]"]) expect(readRecent(raw), String(raw)).toEqual([]);
    expect(readRecent(JSON.stringify(Array.from({ length: 20 }, (_, i) => `q${i}`)))).toHaveLength(8);
  });
});

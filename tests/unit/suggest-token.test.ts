import { describe, expect, it } from "vitest";
import { tokenAt } from "@/lib/suggest-token";

const at = (text: string) => {
  const t = tokenAt(text, text.length);
  return t && `${t.trigger}|${t.query}|${t.start}`;
};

describe("tokenAt", () => {
  it("finds what is being typed at the cursor", () => {
    expect(at("ask @cla")).toBe("@|cla|4");
    expect(at("do #porch li")).toBe("#|porch li|3");
    expect(at("see [[")).toBe("[[||4");
    expect(at("see [[doc:House ru")).toBe("[[|doc:House ru|4");
    expect(at("[[one]] and [[tw")).toBe("[[|tw|12");
    expect(tokenAt("#12 later", 3)).toEqual({ trigger: "#", query: "12", start: 0 });
  });

  it("stays quiet for headings, finished references and other text", () => {
    for (const text of ["# Title", "## ", "#12 ", "[[doc:7]]", "[[doc:7]] ", "[a link", "repo#12", "me@here", "@claude hi", "[[a\nb"]) {
      expect(at(text), text).toBeNull();
    }
  });
});

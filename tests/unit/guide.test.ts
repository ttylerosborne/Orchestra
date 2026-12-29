import { describe, expect, it } from "vitest";
import { GUIDE_BODY, GUIDE_SUMMARY_MAX, guideSummary } from "@/lib/guide";
import { parseRefs } from "@/lib/refs";

describe("the guide agents start with", () => {
  const summary = guideSummary(GUIDE_BODY);

  it("has every house rule in the short version, uncut", () => {
    for (const rule of ["Claim before you start", "Cancel, never delete", "ask_owner", "POST /api/v1/requests", "No em dashes", "Never copy passwords"]) {
      expect(summary).toContain(rule);
    }
    expect(summary).not.toContain("Cut short");
    expect(summary).not.toContain("##");
  });

  it("follows its own rules", () => {
    expect(GUIDE_BODY).not.toContain("\u2014");
    // The examples of links must not link to whatever task 42 and doc 7 happen to be.
    expect(parseRefs(GUIDE_BODY)).toEqual([]);
  });
});

describe("guideSummary", () => {
  it("takes the text above the first heading", () => {
    expect(guideSummary("One\n\nTwo\n\n## More\n\nThree")).toBe("One\n\nTwo");
    expect(guideSummary("One\r\n# More\r\nThree")).toBe("One");
  });

  it("is not fooled by a task number at the start of a line", () => {
    expect(guideSummary("See\n#42 first\n## More")).toBe("See\n#42 first");
  });

  it("takes the start when the guide opens with a heading, or has none", () => {
    expect(guideSummary("# Rules\n\nOne")).toBe("# Rules\n\nOne");
    expect(guideSummary("Just this")).toBe("Just this");
    expect(guideSummary("")).toBe("");
  });

  it("cuts a long one after a whole line, and says so", () => {
    const line = "- A rule that takes up some room.";
    const cut = guideSummary(Array(100).fill(line).join("\n"));
    expect(cut.length).toBeLessThanOrEqual(GUIDE_SUMMARY_MAX);
    const lines = cut.split("\n");
    expect(lines.pop()).toBe("(Cut short. The rest is in the guide.)");
    expect(new Set(lines)).toEqual(new Set([line]));
  });

  it("keeps as much as fits when a short line comes before a long one", () => {
    for (const text of ["Follow these:\n" + "word ".repeat(1000), "# Rules\n\n" + "word ".repeat(1000), "- One\n- " + "x".repeat(5000)]) {
      const cut = guideSummary(text);
      expect(cut.length).toBeLessThanOrEqual(GUIDE_SUMMARY_MAX);
      expect(cut.length).toBeGreaterThan(GUIDE_SUMMARY_MAX / 2);
    }
  });

  it("does not take a comment in a code block for a heading", () => {
    const top = "One\n\n```sh\n# install\nnpm ci\n```\n\nTwo";
    expect(guideSummary(`${top}\n\n## More`)).toBe(top);
    expect(guideSummary(`~~~\n\`\`\`\n# still code\n~~~\nOne\n# More`)).toBe("~~~\n```\n# still code\n~~~\nOne");
  });

  it("cuts one long line or one long word too", () => {
    for (const text of ["word ".repeat(1000), "x".repeat(5000)]) {
      const cut = guideSummary(text);
      expect(cut.length).toBeLessThanOrEqual(GUIDE_SUMMARY_MAX);
      expect(cut.length).toBeGreaterThan(GUIDE_SUMMARY_MAX / 2);
    }
  });
});

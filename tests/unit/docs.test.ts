import { describe, expect, it } from "vitest";
import { ValidationError } from "@/lib/repo";
import { planDocUpsert } from "@/lib/repo/docs";
import { docUpsertSchema } from "@/lib/schemas";

const LIST = "11111111-1111-4111-8111-111111111111";
const doc = { id: "doc-a", number: 7, body_md: "old", list_id: LIST };

describe("planDocUpsert", () => {
  it("creates when no doc has the title", () => {
    expect(planDocUpsert([], { title: "Memory", body_md: "new" })).toEqual({ action: "create" });
  });

  it("overwrites the one doc with the title", () => {
    expect(planDocUpsert([doc], { title: "Memory", body_md: "new" })).toEqual({ action: "update", id: "doc-a" });
  });

  it("can overwrite with an empty body", () => {
    expect(planDocUpsert([doc], { title: "Memory", body_md: "" })).toEqual({ action: "update", id: "doc-a" });
  });

  it("leaves the doc alone when nothing would change", () => {
    expect(planDocUpsert([doc], { title: "Memory", body_md: "old" })).toEqual({ action: "unchanged", id: "doc-a" });
    expect(planDocUpsert([doc], { title: "Memory", body_md: "old", list_id: LIST })).toEqual({ action: "unchanged", id: "doc-a" });
  });

  it("treats a null list_id as a change, but not a missing one", () => {
    expect(planDocUpsert([doc], { title: "Memory", body_md: "old", list_id: null })).toEqual({ action: "update", id: "doc-a" });
  });

  it("refuses to guess between two docs with the same title", () => {
    const plan = () => planDocUpsert([doc, { ...doc, id: "doc-b", number: 9 }], { title: "Memory", body_md: "new" });
    expect(plan).toThrow(ValidationError);
    expect(plan).toThrow(/#7, #9/);
  });
});

describe("docUpsertSchema", () => {
  it("trims the title and requires a body", () => {
    expect(docUpsertSchema.parse({ title: "  Memory ", body_md: "" }).title).toBe("Memory");
    expect(docUpsertSchema.safeParse({ title: "Memory" }).success).toBe(false);
    expect(docUpsertSchema.safeParse({ title: "   ", body_md: "x" }).success).toBe(false);
  });
});

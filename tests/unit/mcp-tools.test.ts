import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GUIDE_BODY, GUIDE_SUMMARY_MAX, guideSummary } from "@/lib/guide";
import { MCP_INSTRUCTIONS, mcpInstructions, MCP_TOOLS } from "@/lib/mcp/tools";

describe("MCP tool definitions", () => {
  it("has its tools in a fixed order", () => {
    expect(MCP_TOOLS.map((t) => t.name)).toEqual([
      "search",
      "list_tasks",
      "get_task",
      "create_task",
      "update_task",
      "claim_task",
      "release_task",
      "add_comment",
      "get_doc",
      "upsert_doc",
      "post_message",
      "get_inbox",
      "ack_mention",
      "ask_owner",
      "list_requests",
      "get_request",
      "withdraw_request",
    ]);
  });

  it.each(MCP_TOOLS.map((t) => [t.name, t] as const))("%s is described for an agent and names its REST endpoints", (_name, tool) => {
    expect(tool.name).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(tool.description).toMatch(/Returns/);
    expect(tool.description).not.toContain("\u2014");
    expect(tool.rest.length).toBeGreaterThan(0);
    for (const endpoint of tool.rest) expect(endpoint).toMatch(/^(GET|POST|PUT|PATCH) \/api\/v1\//);
    // A tool that only reads must stand for GET endpoints only.
    expect(tool.rest.every((e) => e.startsWith("GET "))).toBe(tool.readOnly);
  });

  it.each(MCP_TOOLS.map((t) => [t.name, t] as const))("%s has an input schema an MCP client can read", (_name, tool) => {
    const schema = z.toJSONSchema(tool.input, { io: "input" }) as { type: string; properties: Record<string, unknown> };
    expect(schema.type).toBe("object");
    expect(Object.keys(schema.properties).length).toBeGreaterThan(0);
  });

  it("tells the agent how to refer to tasks", () => {
    expect(MCP_INSTRUCTIONS).toContain("#42");
    expect(MCP_INSTRUCTIONS).not.toContain("\u2014");
  });

  const guide = (summary: string) => ({ id: "x", number: 123456, title: "Guide", updated_at: "", summary });

  it("sends the rules first, then says how to read the rest", () => {
    const text = mcpInstructions(guide(guideSummary(GUIDE_BODY)));
    expect(text).toContain('get_doc, doc "123456"');
    expect(text.indexOf("Claim before you start")).toBeLessThan(text.indexOf(MCP_INSTRUCTIONS));
    expect(text).toContain(MCP_INSTRUCTIONS);
  });

  it("fits in what Claude Code reads, even with the longest summary", () => {
    expect(mcpInstructions(guide("x".repeat(GUIDE_SUMMARY_MAX))).length).toBeLessThanOrEqual(2048);
  });

  it("still explains the tools when there is no guide", () => {
    expect(mcpInstructions(null)).toBe(MCP_INSTRUCTIONS);
  });
});

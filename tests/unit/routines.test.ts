import { afterEach, describe, expect, it, vi } from "vitest";
import { MCP_TOOLS } from "@/lib/mcp/tools";
import { routinePrompt } from "@/lib/routine-prompt";
import { routineText, startRoutine } from "@/lib/routine-send";

const target = { url: "https://api.anthropic.com/v1/claude_code/routines/trig_1/fire", token: "sk-ant-oat01-secret-token" };
const answer = (status: number, body: unknown) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const refused = (message: string) => ({ type: "error", error: { type: "some_error", message } });

afterEach(() => vi.unstubAllGlobals());

describe("startRoutine", () => {
  it("sends what Anthropic's docs ask for and returns the run", async () => {
    const run_url = "https://claude.ai/code/session_1";
    const fetch = answer(200, { type: "routine_fire", claude_code_session_id: "session_1", claude_code_session_url: run_url });
    expect(await startRoutine(target, "hello")).toEqual({ ok: true, status: 200, error: null, run_url });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(target.url);
    expect(init).toMatchObject({ method: "POST", redirect: "manual", body: '{"text":"hello"}' });
    expect(init!.headers).toMatchObject({ authorization: `Bearer ${target.token}`, "anthropic-version": "2023-06-01", "content-type": "application/json" });
  });

  it.each([["not JSON", "oops"], ["no address", {}], ["another site", { claude_code_session_url: "https://example.com/x" }], ["a script", { claude_code_session_url: "javascript:alert(1)" }]])(
    "counts a start as a start when the answer has %s, without a link",
    async (_name, body) => {
      answer(200, body);
      expect(await startRoutine(target, "x")).toEqual({ ok: true, status: 200, error: null, run_url: null });
    },
  );

  it.each([[400, "turned on"], [401, "token"], [403, "isn't allowed"], [404, "address"]])("doesn't ask for another try after %i", async (status, hint) => {
    answer(status, refused("routine is paused"));
    const result = await startRoutine(target, "x");
    expect(result).toMatchObject({ ok: false, status, final: true });
    expect(result.error).toContain(hint);
    expect(result.error).toContain("(routine is paused)");
  });

  it.each([[429, "limit"], [500, "Claude answered 500"], [503, "overloaded"], [302, "Claude answered 302"]])("allows another try after %i", async (status, hint) => {
    answer(status, "");
    const result = await startRoutine(target, "x");
    expect(result).toMatchObject({ ok: false, status, final: false });
    expect(result.error).toContain(hint);
  });

  it("never repeats the token in the reason", async () => {
    answer(401, refused(`bad token ${target.token}`));
    expect((await startRoutine(target, "x")).error).not.toContain("secret");
  });

  it("allows another try when no answer comes", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new DOMException("late", "TimeoutError");
    });
    expect(await startRoutine(target, "x")).toEqual({ ok: false, status: null, error: "No answer within 15 seconds" });
  });
});

describe("the routine's instructions", () => {
  const prompt = routinePrompt("claude");
  it("only name tools that exist", () => {
    const named = [...new Set(prompt.match(/\b(get|post|ack|ask|add|list|update|create|upsert|withdraw)_[a-z]+\b/g))];
    expect(named).toEqual(expect.arrayContaining(["get_inbox", "ack_mention", "post_message", "ask_owner", "get_request"]));
    const tools: string[] = MCP_TOOLS.map((t) => t.name);
    expect(named.filter((n) => !tools.includes(n))).toEqual([]);
  });

  it("look for exactly what is sent", () => {
    expect(routineText({ mentionId: "m-1", messageId: "g-1" })).toBe("mention_id: m-1\nmessage_id: g-1");
    expect(prompt).toContain("mention_id");
    expect(routineText("test")).toContain("test: true");
    expect(routineText("test")).not.toContain("mention_id");
    expect(prompt).toContain('"test: true"');
  });
});

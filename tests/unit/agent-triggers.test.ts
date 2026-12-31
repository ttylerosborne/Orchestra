import { afterEach, describe, expect, it, vi } from "vitest";
import { agentTriggerSchema } from "@/lib/schemas";

const accepts = (webhook_url: string | undefined) => agentTriggerSchema.safeParse({ trigger_mode: "webhook", webhook_url }).success;

describe("agentTriggerSchema", () => {
  it.each(["https://example.com/hook", "  https://example.com:8443/hook?x=1  ", "http://localhost:4000/hook", "http://127.0.0.1:4000"])("accepts %s", (url) => {
    expect(accepts(url)).toBe(true);
  });

  it.each([undefined, "", "example.com", "http://example.com", "http://localhost.example.com", "ftp://example.com", "javascript:alert(1)", "https://me:secret@example.com", `https://example.com/${"a".repeat(2000)}`])(
    "refuses %s",
    (url) => {
      expect(accepts(url)).toBe(false);
    },
  );

  const routine = (routine_url: string, routine_token?: string) => agentTriggerSchema.safeParse({ trigger_mode: "routine", routine_url, routine_token }).success;
  const FIRE = "https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire";

  it("accepts a routine, with a token or keeping the saved one", () => {
    expect(routine(` ${FIRE} `, " sk-ant-oat01-abc_DEF-123 ")).toBe(true);
    expect(routine(FIRE)).toBe(true);
  });

  // The token is sent to this address, so it has to be Claude's.
  it.each([
    "https://example.com/v1/claude_code/routines/trig_01ABC/fire",
    "https://api.anthropic.com.example.com/v1/claude_code/routines/trig_01ABC/fire",
    "https://localhost/v1/claude_code/routines/trig_01ABC/fire",
    "http://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire",
    "https://api.anthropic.com/v1/messages",
    "https://api.anthropic.com/v1/claude_code/routines/../../messages/fire",
    "https://claude.ai/code/routines/trig_01ABC",
    `${FIRE}?x=1`,
    "",
  ])("refuses the routine address %s", (url) => {
    expect(routine(url, "sk-ant-oat01-abcdefghij")).toBe(false);
  });

  it.each(["orc_claude_abcdefghijklmnop", "sk-ant-short", "sk-ant-oat01-with a space", "sk-ant-oat01-line\nbreak12345"])("refuses the token %j", (token) => {
    expect(routine(FIRE, token)).toBe(false);
  });

  describe("on the live site", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("takes https only, also for this computer", () => {
      vi.stubEnv("NODE_ENV", "production");
      expect(accepts("https://example.com/hook")).toBe(true);
      expect(accepts("http://localhost:4000/hook")).toBe(false);
      expect(accepts("http://127.0.0.1:4000")).toBe(false);
      expect(routine(FIRE)).toBe(true);
      expect(routine("http://localhost:4000/v1/claude_code/routines/trig_01ABC/fire")).toBe(false);
    });
  });

  it("needs no address for poll and manual", () => {
    expect(agentTriggerSchema.parse({ trigger_mode: "poll", webhook_url: "nonsense" })).toEqual({ trigger_mode: "poll" });
    expect(agentTriggerSchema.safeParse({ trigger_mode: "manual" }).success).toBe(true);
    expect(agentTriggerSchema.safeParse({ trigger_mode: "sometimes" }).success).toBe(false);
  });
});

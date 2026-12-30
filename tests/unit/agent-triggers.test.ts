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

  describe("on the live site", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("takes https only, also for this computer", () => {
      vi.stubEnv("NODE_ENV", "production");
      expect(accepts("https://example.com/hook")).toBe(true);
      expect(accepts("http://localhost:4000/hook")).toBe(false);
      expect(accepts("http://127.0.0.1:4000")).toBe(false);
    });
  });

  it("needs no address for poll and manual", () => {
    expect(agentTriggerSchema.parse({ trigger_mode: "poll", webhook_url: "nonsense" })).toEqual({ trigger_mode: "poll" });
    expect(agentTriggerSchema.safeParse({ trigger_mode: "manual" }).success).toBe(true);
    expect(agentTriggerSchema.safeParse({ trigger_mode: "sometimes" }).success).toBe(false);
  });
});

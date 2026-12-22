import { describe, expect, it } from "vitest";
import { buildCsp } from "@/lib/csp";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `));

describe("content security policy", () => {
  it("only runs scripts that carry the nonce", () => {
    const script = directive(buildCsp("abc123"), "script-src")!;
    expect(script).toContain("'nonce-abc123'");
    expect(script).not.toContain("unsafe-inline");
    expect(script).not.toContain("unsafe-eval");
    expect(script).not.toMatch(/https?:|\*/);
  });
  it("allows eval only in development, where React needs it", () => {
    expect(directive(buildCsp("n", { dev: true }), "script-src")).toContain("'unsafe-eval'");
  });
  it("keeps pictures and connections to Orchestra when there is no file storage", () => {
    const csp = buildCsp("n");
    expect(directive(csp, "img-src")).toBe("img-src 'self' data: blob:");
    expect(directive(csp, "connect-src")).toBe("connect-src 'self'");
  });
  it("adds the file storage origin, and nothing more of its URL", () => {
    const csp = buildCsp("n", { storageUrl: "https://abc.supabase.co/storage/v1?x=1" });
    expect(directive(csp, "img-src")).toBe("img-src 'self' data: blob: https://abc.supabase.co");
    expect(directive(csp, "connect-src")).toBe("connect-src 'self' https://abc.supabase.co");
    expect(directive(csp, "frame-src")).toBe("frame-src 'self' https://abc.supabase.co");
  });
  it("ignores a storage URL that isn't a URL", () => {
    expect(buildCsp("n", { storageUrl: "not a url; script-src *" })).toBe(buildCsp("n"));
  });
  it("can't be framed, and forms and plugins stay home", () => {
    const csp = buildCsp("n");
    for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "default-src 'self'"]) {
      expect(csp.split("; ")).toContain(d);
    }
  });
});

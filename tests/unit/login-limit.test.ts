import { describe, expect, it } from "vitest";
import { loginBucket } from "@/lib/repo/auth";
import { MIN_PASSWORD_LENGTH, signInWarnings } from "@/lib/sign-in-checks";

describe("who counts as one caller for the sign-in limit", () => {
  it("uses an IPv4 address as it is", () => {
    expect(loginBucket(" 203.0.113.7 ")).toBe("203.0.113.7");
  });
  it("counts a whole IPv6 /64 as one, however it is written", () => {
    const same = ["2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:0db8:0001:0002::1", "2001:DB8:1:2:ffff:ffff:ffff:ffff"];
    for (const ip of same) expect(loginBucket(ip), ip).toBe("2001:db8:1:2::/64");
    expect(loginBucket("2001:db8:1:3::1")).not.toBe("2001:db8:1:2::/64");
    expect(loginBucket("::1")).toBe("0:0:0:0::/64");
  });
  it("never returns an empty or endless value", () => {
    expect(loginBucket("")).toBe("unknown");
    expect(loginBucket("x".repeat(5000)).length).toBeLessThanOrEqual(64);
  });
});

describe("sign-in warnings in Settings", () => {
  const strong = "x".repeat(MIN_PASSWORD_LENGTH);
  it("says nothing when the password is long and the session secret is set", () => {
    expect(signInWarnings({ ORCHESTRA_PASSWORD: strong, SESSION_SECRET: "s" })).toEqual([]);
  });
  it("warns about a short password without showing it", () => {
    const [warning, ...rest] = signInWarnings({ ORCHESTRA_PASSWORD: "hunter2", SESSION_SECRET: "s" });
    expect(rest).toEqual([]);
    expect(warning).toContain("7 characters");
    expect(warning).not.toContain("hunter2");
  });
  it("warns when the session secret is missing", () => {
    expect(signInWarnings({ ORCHESTRA_PASSWORD: strong })).toHaveLength(1);
  });
});

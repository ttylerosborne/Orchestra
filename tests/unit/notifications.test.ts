import { describe, expect, it } from "vitest";
import { digest, eventFor, plainLine, quietUntil } from "@/lib/notifications";
import { DEFAULT_NOTIFICATIONS, NOTIFY_EVENTS, notificationSettingsSchema, pushDeviceSchema } from "@/lib/schemas";

const TZ = "America/New_York";
const settings = (from: string, to: string, on = true) => ({ events: [...NOTIFY_EVENTS], quiet: { on, from, to } });
const until = (from: string, to: string, now: string) => quietUntil(settings(from, to), new Date(now), TZ)?.toISOString() ?? null;

describe("quiet hours", () => {
  // New York is 5 hours behind UTC in winter.
  it.each([
    ["just before they start", "2026-12-30T02:59:59Z", null],
    ["the minute they start", "2026-12-30T03:00:00Z", "2026-12-30T12:00:00.000Z"],
    ["after midnight, with seconds on the clock", "2026-12-30T08:15:42Z", "2026-12-30T12:00:00.000Z"],
    ["the last minute", "2026-12-30T11:59:59Z", "2026-12-30T12:00:00.000Z"],
    ["the minute they end", "2026-12-30T12:00:00Z", null],
    ["midday", "2026-12-30T17:00:00Z", null],
  ])("overnight, %s", (_, now, end) => expect(until("22:00", "07:00", now)).toBe(end));

  it("within one day", () => {
    expect(until("13:00", "14:30", "2026-12-30T18:10:00Z")).toBe("2026-12-30T19:30:00.000Z");
    expect(until("13:00", "14:30", "2026-12-30T19:30:00Z")).toBeNull();
    expect(until("13:00", "14:30", "2026-12-30T05:00:00Z")).toBeNull();
  });

  it("end at the right time on the wall when the clocks change that night", () => {
    // Forward on 2027-03-14, so the night is an hour shorter. Back on 2027-11-07, an hour longer.
    expect(until("22:00", "07:00", "2027-03-14T04:00:00Z")).toBe("2027-03-14T11:00:00.000Z");
    expect(until("22:00", "07:00", "2027-11-07T03:00:00Z")).toBe("2027-11-07T12:00:00.000Z");
  });

  it("can be off", () => expect(quietUntil(settings("22:00", "07:00", false), new Date("2026-12-30T08:00:00Z"), TZ)).toBeNull());
});

describe("which event a message is", () => {
  it.each([
    [{ reply: true, mention: false }, "reply"],
    [{ reply: false, mention: true }, "mention"],
    [{ reply: true, mention: true }, "reply"],
    [{ reply: false, mention: false }, null],
  ])("%o", (said, event) => expect(eventFor(said, NOTIFY_EVENTS)).toBe(event));

  it("falls back to the one he wants, or none", () => {
    expect(eventFor({ reply: true, mention: true }, ["mention"])).toBe("mention");
    expect(eventFor({ reply: true, mention: false }, ["mention"])).toBeNull();
    expect(eventFor({ reply: false, mention: true }, ["reply", "request"])).toBeNull();
  });
});

describe("the text", () => {
  it.each([
    ["**Done**, see [the plan](https://example.com/secret) and `code`", "Done, see the plan and code"],
    ["# Title\n\nFirst line\nsecond line\n\n- one\n- two", "Title First line second line one two"],
    ["<b>bold</b> ![a cat](https://example.com/cat.png)", "bold a cat"],
    ["", ""],
  ])("%j", (markdown, text) => expect(plainLine(markdown)).toBe(text));

  it("is cut without splitting an emoji", () => {
    expect(plainLine("👍👍👍👍", 3)).toBe("👍👍…");
    expect(plainLine("👍👍👍", 3)).toBe("👍👍👍");
  });

  it("survives nesting that is too deep to read", () => {
    for (const mark of [">", "> ", "- ", "*", "["]) expect(plainLine(mark.repeat(10_000) + "hi").length, mark).toBeLessThanOrEqual(180);
  });

  it("counts what waited, and leads to where all of it is", () => {
    const [ask, reply] = [{ event: "request" as const }, { event: "reply" as const }];
    expect(digest([ask, ask])).toMatchObject({ body: "2 questions for you", path: "/needs-me" });
    expect(digest([ask, reply, { event: "failed" }])).toMatchObject({ body: "1 question for you, 1 message from agents, 1 not delivered to an agent", path: "/feed" });
    expect(digest([ask, reply, reply])).toMatchObject({ body: "1 question for you, 2 messages from agents", path: "/" });
  });
});

describe("notificationSettingsSchema", () => {
  const accepts = (value: unknown) => notificationSettingsSchema.safeParse(value).success;
  it("takes the defaults", () => expect(accepts(DEFAULT_NOTIFICATIONS)).toBe(true));
  it("refuses unknown events, broken times and an empty quiet time", () => {
    expect(accepts({ ...DEFAULT_NOTIFICATIONS, events: ["everything"] })).toBe(false);
    for (const from of ["", "24:00", "7:00", "07:60"]) expect(accepts(settings(from, "08:00")), from).toBe(false);
    expect(accepts(settings("07:00", "07:00"))).toBe(false);
    expect(accepts(settings("07:00", "07:00", false))).toBe(true);
  });
});

describe("pushDeviceSchema", () => {
  const device = { address: "https://web.push.apple.com/abc", keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) }, label: "iPhone" };
  const accepts = (change: object) => pushDeviceSchema.safeParse({ ...device, ...change }).success;
  it("takes what a browser gives", () => expect(accepts({})).toBe(true));
  it("refuses an address that isn't https, and keys that can't encrypt", () => {
    for (const address of ["http://example.com/x", "ftp://example.com", "nonsense"]) expect(accepts({ address }), address).toBe(false);
    expect(accepts({ keys: { ...device.keys, p256dh: "short" } })).toBe(false);
    expect(accepts({ keys: { p256dh: device.keys.p256dh } })).toBe(false);
  });
});

// What a notification says and when it may go out. No database access here, that is in src/lib/repo/notifications.ts.
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes } from "mdast";
import { OWNER_TZ } from "./dates";
import type { NotificationSettings, NotifyEvent } from "./schemas";

/** What a device shows. Path is where a tap leads. A newer one with the same tag takes the place of the older one. */
export type PushMessage = { title: string; body: string; path: string; tag: string; badge?: number };

const MAX_BODY = 180;
/** Enough to fill a notification. Reading more would only cost time, and very deep nesting can't be read at all. */
const MAX_READ = 2000;
const MINUTE = 60_000;
const DAY = 24 * 60;

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

function minuteOfDay(at: Date, tz: string): number {
  return minutes(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at));
}

/** When the quiet hours that are on right now end, or null when it isn't quiet. */
export function quietUntil({ quiet }: NotificationSettings, now = new Date(), tz = OWNER_TZ): Date | null {
  if (!quiet.on) return null;
  const [from, to, at] = [minutes(quiet.from), minutes(quiet.to), minuteOfDay(now, tz)];
  const isQuiet = from < to ? at >= from && at < to : at >= from || at < to;
  if (!isQuiet) return null;
  const start = Math.floor(now.getTime() / MINUTE) * MINUTE;
  const end = new Date(start + ((to - at + DAY) % DAY) * MINUTE);
  // The clocks may change during the night, which leaves this an hour off.
  const off = ((to - minuteOfDay(end, tz) + DAY + DAY / 2) % DAY) - DAY / 2;
  return new Date(end.getTime() + off * MINUTE);
}

/** One notification per message, even when it both answers Tyler and mentions him. Null when he wants neither. */
export function eventFor(said: { reply: boolean; mention: boolean }, events: readonly NotifyEvent[]): NotifyEvent | null {
  if (said.reply && events.includes("reply")) return "reply";
  return said.mention && events.includes("mention") ? "mention" : null;
}

function textOf(node: Nodes): string {
  if (node.type === "text" || node.type === "inlineCode" || node.type === "code") return node.value;
  if (node.type === "image") return node.alt ?? "";
  if (node.type === "break") return " ";
  if (!("children" in node)) return "";
  const isBlock = node.children.some((c) => ["paragraph", "heading", "list", "listItem", "blockquote", "code"].includes(c.type));
  return node.children.map(textOf).join(isBlock ? " " : "");
}

/** Markdown as one short line of plain text, for a lock screen. */
export function plainLine(markdown: string, max = MAX_BODY): string {
  const start = markdown.slice(0, MAX_READ);
  let read = start;
  try {
    read = textOf(fromMarkdown(start));
  } catch {
    // Nested too deep. The raw text is better than no notification.
  }
  const text = read.replace(/\s+/g, " ").trim();
  const chars = [...text]; // so a cut never splits an emoji
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
}

/** What gets sent when more than one thing waited for the quiet hours to end, so a morning starts with one buzz. */
export function digest(waiting: { event: NotifyEvent }[]): PushMessage {
  const asks = waiting.filter((w) => w.event === "request").length;
  const failed = waiting.filter((w) => w.event === "failed").length;
  const said = waiting.length - asks - failed;
  const parts = [
    asks && `${asks} ${asks === 1 ? "question" : "questions"} for you`,
    said && `${said} ${said === 1 ? "message" : "messages"} from agents`,
    failed && `${failed} not delivered to an agent`,
  ];
  // Only the feed shows what wasn't delivered. Today has the rest.
  const path = failed ? "/feed" : said ? "/" : "/needs-me";
  return { title: "While it was quiet", body: parts.filter(Boolean).join(", "), path, tag: "digest" };
}

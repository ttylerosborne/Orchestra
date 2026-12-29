export const OWNER_TZ = process.env.OWNER_TZ || "America/New_York";

/** Today's date (YYYY-MM-DD) in the owner's time zone. */
export function todayInOwnerTz(now = new Date(), timeZone = OWNER_TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The same in the browser, which can't read the server's settings. The root layout puts the zone on the page. */
export const ownerToday = () => todayInOwnerTz(new Date(), document.documentElement.dataset.tz);

/** The Sunday that ends the week (Monday to Sunday) containing this date. */
export function endOfWeek(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "Today", "Tomorrow", "Yesterday", "Mon, Dec 22" or "Dec 22, 2027". */
export function formatDue(date: string, today: string): string {
  const diff = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const d = new Date(`${date}T12:00:00Z`);
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  if (Math.abs(diff) < 7 && diff > 0) {
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  }
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

export function formatTimestamp(ts: string | Date): string {
  const d = typeof ts === "string" ? new Date(ts) : ts;
  return d.toLocaleString("en-US", { timeZone: OWNER_TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

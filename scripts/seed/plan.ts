// The parts of the seed script that need no database.
import { OWNER_TZ, todayInOwnerTz } from "../../src/lib/dates";
import type { When } from "./data";

/** The same two that src/lib/db.ts treats as this computer. */
export const isLocalHost = (host: string) => host === "localhost" || host === "127.0.0.1";

/** Why this address must not be seeded, or null if it may. The live database is never on this computer. */
export function reasonNotToSeed(url: string | undefined): string | null {
  if (!url) return "DATABASE_URL is not set. Copy .env.example to .env.local first.";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "DATABASE_URL is not an address this script can read.";
  }
  // The driver also takes a host from the query (?host=), which would win over the one checked here.
  if (parsed.searchParams.has("host")) return "DATABASE_URL names its host in the query. Put it in the address instead.";
  if (!isLocalHost(parsed.hostname)) return "The demo data only goes into a database on this computer, and --force doesn't change that.";
  return null;
}

/** The moment a When stands for. */
export function toDate(when: When, now = new Date()): Date {
  if (typeof when === "number") return new Date(now.getTime() - when * 60_000);
  const [daysAgo, time] = when;
  const day = new Date(`${todayInOwnerTz(now)}T${time}:00Z`);
  day.setUTCDate(day.getUTCDate() - daysAgo);
  // What a clock in the owner's zone shows at that UTC moment tells how far the zone is off.
  const shown = new Intl.DateTimeFormat("sv-SE", { timeZone: OWNER_TZ, dateStyle: "short", timeStyle: "medium" }).format(day);
  return new Date(day.getTime() * 2 - Date.parse(`${shown.replace(" ", "T")}Z`));
}

/** Fills in {key}, {doc:key} and {owner}. */
export function fillIn(text: string, owner: string, numberOf: (type: "task" | "doc", key: string) => number): string {
  return text.replace(/\{(doc:)?([a-z][a-z0-9-]*)\}/g, (_, doc: string | undefined, key: string) => {
    if (doc) return `[[doc:${numberOf("doc", key)}]]`;
    return key === "owner" ? owner : `#${numberOf("task", key)}`;
  });
}

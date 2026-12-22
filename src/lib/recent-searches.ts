// Recent searches, kept in the browser's own storage so they stay on the device.

export const RECENT_KEY = "orchestra.recent-searches";
const MAX = 8;

/** Reads the stored list. Anything unexpected in storage is an empty list, never an error. */
export function readRecent(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((v): v is string => typeof v === "string" && v.trim() !== "").slice(0, MAX);
  } catch {
    return [];
  }
}

/** Puts a search at the top. The same words in other capitals count as the same search. */
export function addRecent(list: string[], query: string): string[] {
  const q = query.trim().replace(/\s+/g, " ");
  if (!q) return list;
  return [q, ...list.filter((old) => old.toLowerCase() !== q.toLowerCase())].slice(0, MAX);
}

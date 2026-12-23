// Pure helpers for search: turning what was typed into a Postgres text query, and reading highlighted snippets.
// No database access here. The queries are in src/lib/repo/search.ts.

const MAX_TERMS = 12;

/**
 * Turns what was typed into the text that Postgres `to_tsquery` reads.
 * Every word must match. Words inside "double quotes" must sit next to each other.
 * A word or phrase with a minus in front (-zoo) must not be there.
 * The last word matches as a prefix, so results show while it is still being typed,
 * unless it is a finished quoted phrase, a single character (which would match nearly everything) or a minus word.
 * Each term is passed as a quoted string, so nothing typed can act as a query operator.
 * Empty when there is nothing to look for. Minus words alone are not a search.
 */
export function buildTsQuery(input: string): string {
  const terms: { text: string; closed: boolean; not: boolean }[] = [];
  for (const m of input.matchAll(/(-?)"([^"]*)("?)|(\S+)/g)) {
    const quoted = m[2] !== undefined;
    const raw = quoted ? m[2] : m[4];
    const not = quoted ? m[1] === "-" : /^-[^-]/.test(raw);
    // Quotes, backslashes and control characters would end the quoted string early.
    const text = (not && !quoted ? raw.slice(1) : raw).replace(/['"\\\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
    if (text) terms.push({ text, closed: quoted && m[3] === '"', not });
  }
  const kept = terms.slice(0, MAX_TERMS);
  if (!kept.some((t) => !t.not)) return "";
  return kept
    .map((t, i) => {
      if (t.not) return `!'${t.text}'`;
      return `'${t.text}'${i === kept.length - 1 && !t.closed && t.text.length > 1 ? ":*" : ""}`;
    })
    .join(" & ");
}

/** "12" or "#12" is a task number. Anything else is not. */
export function taskNumberIn(input: string): number | null {
  const m = /^#?(\d{1,15})$/.exec(input.trim());
  return m ? Number(m[1]) : null;
}

/**
 * Postgres matches word stems, so "meeti" finds nothing although "meet" and "meeting" both do.
 * When a search comes back empty, this drops the last letter of the last word so the search can try again.
 * Returns null when there is nothing sensible left to drop.
 */
export function loosenQuery(input: string): string | null {
  const m = /^(.*?)(\p{L}{5,})$/u.exec(input.trimEnd());
  if (!m || (m[1].split('"').length - 1) % 2 === 1) return null; // not inside an open quote
  return m[1] + m[2].slice(0, -1);
}

// Markers that ts_headline puts around each matched word. Control characters, so they can't be typed into a note.
export const MARK_START = "\u0001";
export const MARK_STOP = "\u0002";

/**
 * Splits a marked snippet into plain text and the [start, end) positions of the matched words.
 * Clients highlight from the positions, so no one has to trust HTML that came out of user text.
 */
export function readSnippet(marked: string): { text: string; marks: [number, number][] } {
  const marks: [number, number][] = [];
  let text = "";
  let open: number | null = null;
  for (const ch of marked.replace(/\s+/g, " ").trim()) {
    if (ch === MARK_START) open = text.length;
    else if (ch === MARK_STOP) {
      if (open !== null && text.length > open) marks.push([open, text.length]);
      open = null;
    } else text += ch;
  }
  return { text, marks };
}

/** Cuts a snippet into marked and plain pieces, in order, for a screen to draw. Bad positions are skipped, not trusted. */
export function splitSnippet(text: string, marks: [number, number][]): { text: string; marked: boolean }[] {
  const parts: { text: string; marked: boolean }[] = [];
  let at = 0;
  for (const [from, to] of marks) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < at || to <= from || to > text.length) continue;
    if (from > at) parts.push({ text: text.slice(at, from), marked: false });
    parts.push({ text: text.slice(from, to), marked: true });
    at = to;
  }
  if (at < text.length) parts.push({ text: text.slice(at), marked: false });
  return parts;
}

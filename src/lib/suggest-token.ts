export type Token = { trigger: string; query: string; start: number };

/** The "@cla", "#porch li" or "[[house ru" being typed at the cursor, if any. Only # and [[ searches may hold spaces. */
export function tokenAt(text: string, caret: number): Token | null {
  const before = text.slice(0, caret);
  const link = /\[\[([^[\]\n]{0,60})$/.exec(before);
  if (link) return { trigger: "[[", query: link[1], start: link.index };
  const match = /(?:^|[\s(])([@#])([^\s@#][^@#\n]{0,60})?$/.exec(before);
  if (!match) return null;
  const [, trigger, query = ""] = match;
  if (trigger === "@" && /\s/.test(query)) return null;
  if (/^\d+\s/.test(query)) return null; // "#12 " is finished
  return { trigger, query, start: caret - query.length - 1 };
}

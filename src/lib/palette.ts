// Small pure helpers for the command palette and the keyboard shortcuts, kept apart so unit tests can reach them.

/** What the palette needs to know about the thing a key was pressed in. */
export type KeyTarget = { tagName?: string; isContentEditable?: boolean; type?: string } | null;

const TEXT_FREE_INPUTS = ["button", "checkbox", "radio", "submit", "reset", "range", "color", "file"];

/**
 * True when a key press is text going into a field, so a one-letter shortcut must stay out of the way.
 * A checkbox or a button doesn't take text, so shortcuts still work with one focused.
 */
export function isTyping(target: KeyTarget): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toLowerCase();
  if (tag === "textarea" || tag === "select") return true;
  if (tag === "input") return !TEXT_FREE_INPUTS.includes((target.type ?? "text").toLowerCase());
  return false;
}

export type Command = { id: string; label: string; keywords?: string };

/** The commands that have every typed word somewhere in their label or keywords. All of them for an empty query. */
export function matchCommands<T extends Command>(query: string, commands: T[]): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return commands;
  return commands.filter((c) => {
    const text = `${c.label} ${c.keywords ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The id of the list or task a path is about, for "new task goes in this list" and "mark this task done". */
export function pathId(path: string, kind: "lists" | "tasks"): string | null {
  const m = path.match(new RegExp(`^/${kind}/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$`, "i"));
  return m ? m[1] : null;
}

/** Other parts of the page open the palette by sending this event, so they need not share state with it. */
export const OPEN_PALETTE = "orchestra:open-palette";

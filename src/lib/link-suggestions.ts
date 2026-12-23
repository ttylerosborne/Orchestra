// What the # and [[ pickers offer. See SuggestTextarea.
import type { Suggestion, SuggestSource } from "@/components/SuggestTextarea";
import { getJson } from "./get-json";

type Item = { number: number; title: string };

const find = (q: string) => getJson<{ tasks: Item[]; docs: Item[] }>(`/suggest?q=${encodeURIComponent(q)}`, { reload: false });
const task = (t: Item): Suggestion => ({ insert: `#${t.number}`, label: t.title, detail: `#${t.number}` });
// By number, so the link still works after the doc is renamed. It shows as the doc's title.
const doc = (d: Item): Suggestion => ({ insert: `[[doc:${d.number}]]`, label: d.title, detail: "Doc" });

export const suggestTaskLinks: SuggestSource = async (q) => (await find(q)).tasks.map(task);

// For [[, which also opens where #12 wouldn't be a link, like right after a word.
const taskInBrackets = (t: Item): Suggestion => ({ ...task(t), insert: `[[task:${t.number}]]` });

/** Tasks and docs. Typing [[doc: or [[task: first narrows it to that kind. */
const suggestLinks = (task: (t: Item) => Suggestion): SuggestSource => async (q) => {
  const [, kind, rest] = /^(?:(task|doc):)?(.*)$/i.exec(q)!;
  const { tasks, docs } = await find(rest);
  const only = kind?.toLowerCase();
  if (only) return only === "doc" ? docs.map(doc) : tasks.map(task);
  // Room for both kinds on a phone.
  const docsShown = docs.slice(0, Math.max(3, 8 - tasks.length));
  return [...tasks.slice(0, 8 - docsShown.length).map(task), ...docsShown.map(doc)];
};

export const linkSources: Record<string, SuggestSource> = { "#": suggestLinks(task), "[[": suggestLinks(taskInBrackets) };

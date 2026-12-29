"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";
import type { SearchItem, SearchView } from "@/app/(app)/search/view";
import { ActorName } from "@/components/ActorName";
import { SEARCH_TYPES, STATUS_LABEL, type SearchType } from "@/lib/schemas";
import { addRecent, RECENT_KEY, readRecent } from "@/lib/recent-searches";
import { splitSnippet } from "@/lib/search";

type Filter = SearchType | "all";
type State = { q: string; type: Filter; everything: boolean };

const PAGE = 20;
const WAIT_MS = 200;
const TYPE_LABEL: Record<SearchType, string> = { task: "Task", doc: "Doc", comment: "Comment", message: "Message" };
const TAB_LABEL: Record<Filter, string> = { all: "All", task: "Tasks", doc: "Docs", comment: "Comments", message: "Messages" };

function params(s: State, offset = 0): URLSearchParams {
  const p = new URLSearchParams({ q: s.q.trim() });
  if (s.type !== "all") p.set("type", s.type);
  if (s.everything) {
    p.set("include_done", "true");
    p.set("include_archived", "true");
  }
  p.set("limit", String(PAGE));
  if (offset) p.set("offset", String(offset));
  return p;
}

/** The address of the screen for this search, so reload, back and bookmarks all return to it. */
function address(s: State): string {
  const p = new URLSearchParams();
  if (s.q.trim()) p.set("q", s.q.trim());
  if (s.type !== "all") p.set("type", s.type);
  if (s.everything) p.set("all", "1");
  const text = p.toString();
  return text ? `/search?${text}` : "/search";
}

// Recent searches live in this browser only. They are read through a store so the server and the first paint agree.
function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(RECENT_KEY, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(RECENT_KEY, onChange);
  };
}
const stored = () => window.localStorage.getItem(RECENT_KEY) ?? "";

function saveRecent(next: string[]) {
  try {
    if (next.length) window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(RECENT_KEY);
  } catch {
    // Private browsing can refuse storage. Search still works without the list.
  }
  window.dispatchEvent(new Event(RECENT_KEY));
}

/** Where a result lives, in a few words. */
function place(r: SearchItem): string {
  if (r.type === "task") return r.list?.name ?? "";
  if (r.type === "doc") return r.list ? `Docs, ${r.list.name}` : "Docs";
  if (r.type === "comment") return `#${r.task?.number} in ${r.list?.name}`;
  return "Feed";
}

function Snippet({ item }: { item: SearchItem }) {
  if (!item.snippet) return null;
  return (
    <p className="mt-0.5 line-clamp-3 break-words text-sm text-zinc-600 dark:text-zinc-400" data-testid="snippet">
      {splitSnippet(item.snippet, item.snippet_marks).map((part, i) =>
        part.marked ? (
          <mark key={i} className="rounded bg-amber-200/80 px-0.5 text-zinc-900 dark:bg-amber-400/30 dark:text-zinc-100">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </p>
  );
}

function Result({ item, onOpen }: { item: SearchItem; onOpen: () => void }) {
  return (
    <li className="border-b border-zinc-100 last:border-0 dark:border-zinc-800" data-testid="search-result" data-type={item.type}>
      <Link href={item.url} onClick={onOpen} className="-mx-2 block rounded-lg px-2 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
          <span className="chip bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">{TYPE_LABEL[item.type]}</span>
          <span data-testid="result-place">{place(item)}</span>
          {item.author && <ActorName actor={item.author} />}
          {item.type === "task" && item.status && item.status !== "todo" && <span>{STATUS_LABEL[item.status]}</span>}
          <span className="text-zinc-400">{item.when}</span>
        </div>
        <div className="mt-0.5 break-words font-medium">
          {item.type === "task" && <span className="mr-1.5 font-normal text-zinc-400">#{item.number}</span>}
          {item.title}
        </div>
        <Snippet item={item} />
      </Link>
    </li>
  );
}

export function SearchScreen({ start, initial }: { start: State; initial: SearchView | null }) {
  const router = useRouter();
  const [state, setState] = useState(start);
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const recent = readRecent(useSyncExternalStore(subscribe, stored, () => ""));

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef<AbortController>(undefined);

  const load = async (s: State, offset: number) => {
    request.current?.abort();
    const mine = (request.current = new AbortController());
    setBusy(true);
    try {
      const res = await fetch(`/search/data?${params(s, offset)}`, { signal: mine.signal });
      // Signed out: the server sent us to the sign-in page. Reload so the browser goes there too.
      if (res.redirected) return window.location.reload();
      if (!res.ok) throw new Error("search failed");
      const page: SearchView = await res.json();
      if (mine.signal.aborted) return;
      setView((old) => (offset && old ? { ...page, results: [...old.results, ...page.results] } : page));
      setFailed(false);
      setBusy(false);
    } catch {
      if (mine.signal.aborted) return; // a newer search took over
      setFailed(true);
      setBusy(false);
    }
  };

  /** Every change to the box or the filters comes through here. Typing waits a moment, filters search at once. */
  const change = (next: State, wait = 0) => {
    setState(next);
    clearTimeout(timer.current);
    window.history.replaceState(null, "", address(next));
    if (!next.q.trim()) {
      request.current?.abort();
      setView(null);
      setBusy(false);
      setFailed(false);
      return;
    }
    timer.current = setTimeout(() => void load(next, 0), wait);
  };

  const remember = () => saveRecent(addRecent(recent, state.q));
  const total = view ? SEARCH_TYPES.reduce((sum, t) => sum + view.counts[t], 0) : 0;
  const count = (f: Filter) => (view ? (f === "all" ? total : view.counts[f]) : null);
  const searching = state.q.trim() !== "";

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Search</h1>
      <form
        role="search"
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!searching) return;
          remember();
          // A task number goes straight to the task.
          const first = view?.results[0];
          if (first?.exact) router.push(first.url);
        }}
      >
        <input
          type="search"
          value={state.q}
          onChange={(e) => change({ ...state, q: e.target.value }, WAIT_MS)}
          maxLength={200}
          autoFocus
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Search everything"
          aria-label="Search"
          className="input w-full"
        />
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Show">
        {(["all", ...SEARCH_TYPES] as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={state.type === f}
            onClick={() => change({ ...state, type: f })}
            className={`rounded-full border px-3 py-1.5 text-sm max-md:min-h-11 max-md:min-w-11 ${
              state.type === f
                ? "border-indigo-600 bg-indigo-600 text-white"
                : "border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            {TAB_LABEL[f]}
            {count(f) !== null && <span className={`ml-1.5 text-xs ${state.type === f ? "text-indigo-100" : "text-zinc-400"}`}>{count(f)}</span>}
          </button>
        ))}
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm max-md:min-h-11 text-zinc-600 dark:text-zinc-400">
        <input type="checkbox" checked={state.everything} onChange={(e) => change({ ...state, everything: e.target.checked })} className="size-4" />
        Include done tasks and archived lists
      </label>

      {failed && (
        <p role="alert" className="mt-6 text-sm text-red-600 dark:text-red-400">
          Search didn&apos;t load.{" "}
          <button type="button" className="tap underline" onClick={() => change(state)}>
            Try again
          </button>
        </p>
      )}

      {!searching && (
        <section className="mt-8" aria-label="Recent searches">
          <div className="flex items-center justify-between">
            <h2 className="section-title">Recent searches</h2>
            {recent.length > 0 && (
              <button type="button" className="tap text-xs text-zinc-500 underline" onClick={() => saveRecent([])}>
                Clear
              </button>
            )}
          </div>
          {recent.length ? (
            <ul>
              {recent.map((q) => (
                <li key={q}>
                  <button
                    type="button"
                    onClick={() => change({ ...state, q })}
                    className="-mx-2 block w-[calc(100%+1rem)] truncate rounded-lg px-2 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900"
                  >
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-zinc-500">Searches you open a result from show up here, on this device only.</p>
          )}
        </section>
      )}

      {searching && view && (
        <section className="mt-4" aria-label="Results" aria-busy={busy} data-testid="search-results" data-query={view.query}>
          {view.loosened_to && (
            <p className="mb-2 text-sm text-zinc-500" data-testid="loosened">
              Nothing for &ldquo;{view.query}&rdquo;. Showing results for &ldquo;{view.loosened_to}&rdquo;.
            </p>
          )}
          <ul>
            {view.results.map((r) => (
              <Result key={`${r.type}-${r.id}`} item={r} onOpen={remember} />
            ))}
          </ul>
          {!view.results.length && (
            <p className="mt-10 text-center text-sm text-zinc-500">
              {total > 0
                ? `Nothing of this kind. ${TAB_LABEL.all} has ${total}.`
                : state.everything
                  ? "Nothing found."
                  : "Nothing found. Done tasks and archived lists are not included."}
            </p>
          )}
          {view.has_more && (
            <div className="mt-3 text-center">
              <button type="button" className="btn-ghost" disabled={busy} onClick={() => void load(state, view.results.length)}>
                {busy ? "Loading…" : "Show more"}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

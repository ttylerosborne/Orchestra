"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createDocAction, createTaskAction, toggleDoneAction } from "@/app/actions";
import { useSave } from "@/components/ActionForm";
import type { SearchView } from "@/app/(app)/search/view";
import { OPEN_PALETTE, isTyping, matchCommands, pathId, type Command } from "@/lib/palette";

type NavList = { id: string; name: string };
type Mode = "jump" | "task" | "doc" | "help";
type Item = Command & { hint?: string; run: () => void };
type Hit = { id: string; label: string; hint: string; url: string };

const SHORTCUTS: [string, string][] = [
  ["⌘K", "Open this palette (Ctrl K on other keyboards)"],
  ["N", "New task"],
  ["/", "Go to search"],
  ["D", "Mark the open task done, or not done"],
  ["?", "Show these shortcuts"],
  ["Esc", "Close"],
];

function Key({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-zinc-300 bg-zinc-50 px-1.5 py-0.5 font-sans text-xs text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
      {children}
    </kbd>
  );
}

/** A letter shortcut, also with Caps Lock on, but not with Shift held. */
function isLetter(e: KeyboardEvent, letter: string) {
  return e.key.toLowerCase() === letter && !e.shiftKey;
}

/** Cmd-K palette and the one-key shortcuts. It sits in the app layout, so it works on every screen. */
export function CommandPalette({ lists }: { lists: NavList[] }) {
  const router = useRouter();
  const path = usePathname();
  const [mode, setMode] = useState<Mode | null>(null);
  const [seed, setSeed] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const opener = useRef<HTMLElement | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const open = (next: Mode, title = "") => {
    if (!mode) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSeed(title);
    setMode(next);
  };
  const close = (refocus = true) => {
    setMode(null);
    if (refocus) opener.current?.focus();
  };
  const say = (text: string) => {
    clearTimeout(noteTimer.current);
    setNote(text);
    noteTimer.current = setTimeout(() => setNote(null), 4000);
  };
  const go = (href: string) => {
    close(false);
    router.push(href);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Cmd-K works anywhere, also while typing. The one-key shortcuts below never fire in a field.
      // On the Mac only Cmd-K opens it, because Ctrl-K there deletes to the end of the line in a text field.
      const mac = /Mac|iPhone|iPad/.test(navigator.platform);
      if ((mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (mode) close();
        else open("jump");
        return;
      }
      if (mode) {
        // Escape closes it wherever the focus is. The dialog handles the key itself while focus is inside.
        if (e.key === "Escape" && !e.defaultPrevented) close();
        return;
      }
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (isTyping(e.target as HTMLElement | null)) return;
      if (e.key === "?") open("help");
      else if (isLetter(e, "n")) open("task");
      else if (e.key === "/") {
        const box = document.querySelector<HTMLInputElement>('input[type="search"]');
        if (box) box.focus();
        else router.push("/search");
      } else return;
      e.preventDefault();
    };
    const onOpen = () => open("jump");
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE, onOpen);
    };
  });

  const addTask = (fd: FormData) => {
    const title = String(fd.get("title") ?? "").trim();
    if (!title) return;
    const list = lists.find((l) => l.id === fd.get("list_id"));
    close();
    startTransition(async () => {
      try {
        await createTaskAction(fd);
        say(list ? `Added "${title}" to ${list.name}.` : `Added "${title}".`);
      } catch {
        say(`"${title}" could not be added. Try again.`);
      }
    });
  };
  const addDoc = (fd: FormData) => {
    if (!String(fd.get("title") ?? "").trim()) return;
    close(false);
    startTransition(async () => {
      try {
        await createDocAction(fd); // the action opens the new doc
      } catch {
        say("That doc could not be created. Try again.");
      }
    });
  };

  /** Keeps Tab inside the palette while it is open. */
  const trap = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
    if (e.key !== "Tab") return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("input, select, button")];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
  };

  const title = { jump: "Command palette", task: "New task", doc: "New doc", help: "Keyboard shortcuts" };

  return (
    <>
      {mode && (
        <div
          data-palette
          className="fixed inset-0 z-50 flex items-start justify-center bg-zinc-950/40 p-4 pt-[12vh]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={title[mode]}
            tabIndex={-1} // a click on plain text inside keeps the focus in the dialog, so the keys keep working
            onKeyDown={trap}
            className="w-full max-w-xl overflow-hidden outline-none rounded-xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
          >
            {mode === "jump" && <Jump lists={lists} go={go} open={open} />}
            {mode === "task" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addTask(new FormData(e.currentTarget));
                }}
                className="flex flex-col gap-3 p-4"
              >
                <div className="text-sm font-medium text-zinc-500">New task</div>
                <input name="title" aria-label="Task title" placeholder="What needs doing?" defaultValue={seed} autoFocus required maxLength={500} autoComplete="off" className="input" />
                <div className="flex items-center gap-2">
                  {lists.length > 0 && (
                    <select name="list_id" aria-label="List" defaultValue={pathId(path, "lists") ?? lists[0].id} className="input min-w-0 flex-1 py-1.5 text-sm">
                      {lists.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <button type="submit" className="btn-primary ml-auto">
                    Add task
                  </button>
                </div>
              </form>
            )}
            {mode === "doc" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addDoc(new FormData(e.currentTarget));
                }}
                className="flex flex-col gap-3 p-4"
              >
                <div className="text-sm font-medium text-zinc-500">New doc</div>
                <div className="flex gap-2">
                  <input name="title" aria-label="Doc title" placeholder="Doc title" defaultValue={seed} autoFocus required maxLength={500} autoComplete="off" className="input min-w-0 flex-1" />
                  <button type="submit" className="btn-primary">
                    Create doc
                  </button>
                </div>
              </form>
            )}
            {mode === "help" && (
              <div className="p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-zinc-500">Keyboard shortcuts</h2>
                  <button type="button" autoFocus onClick={() => close()} className="btn-ghost -my-1 py-1">
                    Close
                  </button>
                </div>
                <dl className="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
                  {SHORTCUTS.map(([key, what]) => (
                    <div key={key} className="contents">
                      <dt>
                        <Key>{key}</Key>
                      </dt>
                      <dd>{what}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-xs text-zinc-500">The one-key shortcuts wait while you are typing in a field.</p>
              </div>
            )}
          </div>
        </div>
      )}
      {note && (
        <div role="status" data-testid="palette-note" className="fixed bottom-[calc(6rem+var(--safe-bottom))] left-1/2 z-50 max-w-[90vw] -translate-x-1/2 truncate rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white shadow-lg md:bottom-8 dark:bg-zinc-100 dark:text-zinc-900">
          {note}
        </div>
      )}
    </>
  );
}

/** The first view: type to filter commands and lists, and to find tasks and docs. */
function Jump({ lists, go, open }: { lists: NavList[]; go: (href: string) => void; open: (mode: Mode, title?: string) => void }) {
  const [q, setQ] = useState("");
  // The results, with the query they answer. They only show while that is still what is typed,
  // so Enter can never open something found for an earlier query.
  const [found, setFound] = useState<{ q: string; hits: Hit[] }>({ q: "", hits: [] });
  // The highlighted option by id, not by position: results arriving above it must not move the highlight.
  const [active, setActive] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef<AbortController>(undefined);

  // Closing the palette drops a lookup that is waiting to start or on its way.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      request.current?.abort();
    },
    [],
  );

  const find = async (text: string) => {
    request.current?.abort();
    const mine = (request.current = new AbortController());
    try {
      const res = await fetch(`/search/data?${new URLSearchParams({ q: text, type: "task,doc", include_done: "true", limit: "6" })}`, { signal: mine.signal });
      // Signed out: the server sent us to the sign-in page. Reload so the browser goes there too.
      if (res.redirected) return window.location.reload();
      if (!res.ok) throw new Error("search failed");
      const view: SearchView = await res.json();
      if (mine.signal.aborted) return;
      setFound({
        q: text,
        hits: view.results.map((r) => ({
          id: `${r.type}-${r.id}`,
          label: r.type === "task" ? `#${r.number} ${r.title}` : r.title,
          hint: r.type === "task" ? [r.list?.name ?? "Task", r.status === "done" ? "Done" : ""].filter(Boolean).join(", ") : "Doc",
          url: r.url,
        })),
      });
    } catch {
      // The commands still work without search.
    }
  };

  const change = (text: string) => {
    setQ(text);
    setActive(null);
    clearTimeout(timer.current);
    request.current?.abort(); // an answer to the old query must not land now
    if (text.trim()) timer.current = setTimeout(() => find(text.trim()), 150);
  };

  const typed = q.trim();
  const commands: Item[] = [
    { id: "new-task", label: "New task", keywords: "add create todo", hint: "N", run: () => open("task") },
    { id: "new-doc", label: "New doc", keywords: "add create document page", run: () => open("doc") },
    { id: "go-today", label: "Go to Today", keywords: "home", run: () => go("/") },
    { id: "go-needs-me", label: "Go to Needs me", keywords: "questions decide review answer inbox", run: () => go("/needs-me") },
    { id: "go-feed", label: "Go to Feed", keywords: "chat messages", run: () => go("/feed") },
    { id: "go-docs", label: "Go to Docs", keywords: "documents", run: () => go("/docs") },
    { id: "go-search", label: "Go to Search", hint: "/", run: () => go("/search") },
    { id: "help", label: "Keyboard shortcuts", keywords: "help keys", hint: "?", run: () => open("help") },
    ...lists.map((l) => ({ id: `list-${l.id}`, label: l.name, hint: "List", run: () => go(`/lists/${l.id}`) })),
  ];
  const items: Item[] = [
    ...matchCommands(typed, commands),
    ...(typed
      ? [
          ...(found.q === typed ? found.hits : []).map((h) => ({ id: h.id, label: h.label, hint: h.hint, run: () => go(h.url) })),
          { id: "search-for", label: `Search everything for "${typed}"`, run: () => go(`/search?q=${encodeURIComponent(typed)}`) },
          { id: "new-task-titled", label: `New task "${typed}"`, run: () => open("task", typed) },
        ]
      : []),
  ];
  const at = Math.max(0, items.findIndex((i) => i.id === active)); // the first option until one is picked

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      setActive(items[next].id);
      document.getElementById(`palette-${items[next].id}`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      items[at]?.run();
    }
  };

  return (
    <>
      <input
        role="combobox"
        aria-label="Jump to or run a command"
        aria-expanded="true"
        aria-controls="palette-options"
        aria-activedescendant={items[at] ? `palette-${items[at].id}` : undefined}
        aria-autocomplete="list"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        value={q}
        onChange={(e) => change(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Jump to a list, task or doc, or run a command"
        className="w-full border-b border-zinc-200 bg-transparent px-4 py-3.5 text-base outline-none dark:border-zinc-700"
      />
      <ul id="palette-options" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-1.5">
        {items.map((item, i) => (
          <li
            key={item.id}
            id={`palette-${item.id}`}
            role="option"
            aria-selected={i === at}
            onMouseMove={() => setActive(item.id)}
            onMouseDown={(e) => e.preventDefault()} // keep the caret in the box
            onClick={item.run}
            className={`flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2 text-sm ${i === at ? "bg-indigo-600 text-white" : ""}`}
          >
            <span className="truncate">{item.label}</span>
            {item.hint && <span className={`shrink-0 text-xs ${i === at ? "text-indigo-100" : "text-zinc-400"}`}>{item.hint}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

/** On a task's page: D marks that task done, or not done again. */
export function DoneShortcut({ id, done }: { id: string; done: boolean }) {
  const { save } = useSave();
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isLetter(e, "d") || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (isTyping(e.target as HTMLElement | null) || document.querySelector("[data-palette]")) return;
      e.preventDefault();
      const fd = new FormData();
      fd.set("id", id);
      fd.set("done", done ? "0" : "1");
      saveRef.current(() => toggleDoneAction(fd));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, done]);
  return null;
}

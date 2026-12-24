"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FeedMessage, FeedPage, FeedThread } from "@/app/(app)/feed/view";
import { postMessageAction } from "@/app/actions";
import { Markdown } from "@/components/Markdown";
import { SuggestTextarea, type SuggestSource } from "@/components/SuggestTextarea";
import { useUnread } from "@/components/UnreadReplies";
import { getJson } from "@/lib/get-json";
import { linkSources } from "@/lib/link-suggestions";
import { remarkMentions } from "@/lib/remark-mentions";

const POLL_MS = 4000;

const isAtBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 40;

/** A window can be on screen while he works in another one. Phones show one app at a time. */
const isLooking = () => document.visibilityState === "visible" && (document.hasFocus() || window.matchMedia("(pointer: coarse)").matches);

/** Adds or updates threads, the most recently active last. */
function mergeThreads(old: FeedThread[], fresh: FeedThread[]): FeedThread[] {
  const byId = new Map(old.map((t) => [t.message.id, t]));
  for (const t of fresh) byId.set(t.message.id, t);
  return [...byId.values()].sort((a, b) =>
    a.last_activity_at === b.last_activity_at ? (a.message.id < b.message.id ? -1 : 1) : a.last_activity_at < b.last_activity_at ? -1 : 1,
  );
}

/** How much of the screen the iPhone keyboard leaves, or null when it is closed. */
function useKeyboard() {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const read = () => setBox(vv.scale === 1 && window.innerHeight - vv.height > 120 ? { top: vv.offsetTop, height: vv.height } : null);
    vv.addEventListener("resize", read);
    vv.addEventListener("scroll", read);
    return () => {
      vv.removeEventListener("resize", read);
      vv.removeEventListener("scroll", read);
    };
  }, []);
  return box;
}

const STATE_LABEL = { pending: "sent", delivered: "sent", seen: "seen", replied: "replied", failed: "failed", held: "held" } as const;

function MentionState({ mention }: { mention: FeedMessage["mentions"][number] }) {
  const [open, setOpen] = useState(false);
  const text = `@${mention.actor.handle} ${STATE_LABEL[mention.status]}`;
  if (mention.status === "held") {
    return (
      <span data-testid="mention-state" className="text-amber-700 dark:text-amber-400">
        {text}: {mention.last_error}
      </span>
    );
  }
  if (mention.status !== "failed") {
    return (
      <span data-testid="mention-state" className={mention.status === "replied" ? "text-emerald-700 dark:text-emerald-400" : ""}>
        {text}
      </span>
    );
  }
  return (
    <span data-testid="mention-state" className="text-red-600 dark:text-red-400">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="underline">
        {text}
      </button>
      {open && <span> ({mention.last_error || "no details"})</span>}
    </span>
  );
}

function MessageView({ message, onReply, focused = false }: { message: FeedMessage; onReply: (m: FeedMessage) => void; focused?: boolean }) {
  const { author, mentions } = message;
  const plugins = useMemo(() => [remarkMentions(mentions.map((m) => m.actor.handle))], [mentions]);
  const agentMentions = mentions.filter((m) => m.actor.kind === "agent");
  return (
    <div
      id={`m-${message.id}`}
      data-testid="message"
      data-focused={focused || undefined}
      className={focused ? "rounded bg-amber-100 outline-[6px] outline-amber-100 dark:bg-amber-950 dark:outline-amber-950" : undefined}
    >
      <div className="flex items-center gap-2 text-xs text-zinc-500">
        <span className={`text-sm font-medium ${author.kind === "agent" ? "text-violet-600 dark:text-violet-400" : "text-zinc-800 dark:text-zinc-200"}`}>
          {author.display_name}
        </span>
        {author.kind === "agent" && <span className="chip bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">agent</span>}
        <span>{message.when}</span>
        {message.unread && <span className="chip bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">new</span>}
      </div>
      <div className="break-words">
        <Markdown refs={message.refs} plugins={plugins}>{message.body_md}</Markdown>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 text-xs text-zinc-500">
        {agentMentions.map((m) => (
          <MentionState key={m.id} mention={m} />
        ))}
        <button type="button" onClick={() => onReply(message)} className="py-1 font-medium hover:text-zinc-800 dark:hover:text-zinc-200">
          Reply
        </button>
      </div>
    </div>
  );
}

type FeedProps = { initial: FeedPage; agents: { handle: string; name: string }[]; focus?: string };
type Composer = {
  draft: string;
  setDraft: (draft: string) => void;
  replyTo: FeedMessage | null;
  setReplyTo: (message: FeedMessage | null) => void;
};

/** Starts over when it opens on another message, but keeps what he was writing. */
export function Feed(props: FeedProps) {
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<FeedMessage | null>(null);
  return <FeedView key={props.focus} {...props} {...{ draft, setDraft, replyTo, setReplyTo }} />;
}

function FeedView({ initial, agents, focus, draft, setDraft, replyTo, setReplyTo }: FeedProps & Composer) {
  const [threads, setThreads] = useState(initial.threads);
  const [cursor, setCursor] = useState(initial.next_cursor);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasNew, setHasNew] = useState(false);
  const [offline, setOffline] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyboard = useKeyboard();

  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // Opened on one message (from search): start there instead of at the newest.
  const atBottom = useRef(!focus);
  const heightBeforeOlder = useRef<number | null>(null);
  const latest = useRef(initial.threads);
  const { markRead } = useUnread();
  const unread = useRef(initial.unread);

  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  /** Marks agent replies as read: the message he opened, or all of them once he is at the bottom. */
  const markSeen = useCallback(() => {
    if (!isLooking()) return;
    const ids = unread.current.filter((id) => atBottom.current || id === focus);
    if (!ids.length) return;
    unread.current = unread.current.filter((id) => !ids.includes(id));
    const seen = (m: FeedMessage) => (ids.includes(m.id) ? { ...m, unread: false } : m);
    markRead(ids).then(
      () => {
        latest.current = latest.current.map((t) => ({ ...t, message: seen(t.message), replies: t.replies.map(seen) }));
        setThreads(latest.current);
      },
      () => {}, // the next refresh brings them back and tries again
    );
  }, [focus, markRead]);

  const refresh = useCallback(async () => {
    const page = await getJson<FeedPage>("/feed/data").catch(() => null);
    setOffline(!page);
    if (!page) return;
    const old = latest.current;
    const known = new Set(old.map((t) => t.message.id));
    // After a long sleep nothing may overlap. Start again from the newest page instead of leaving a gap.
    const gap = page.next_cursor !== null && !page.threads.some((t) => known.has(t.message.id));
    const next = gap ? page.threads : mergeThreads(old, page.threads);
    if (gap) setCursor(page.next_cursor);
    if (!atBottom.current && next.at(-1)?.last_activity_at !== old.at(-1)?.last_activity_at) setHasNew(true);
    latest.current = next;
    unread.current = page.unread;
    setThreads(next);
  }, []);

  const loadOlder = async () => {
    if (!cursor || loadingOlder) return;
    setLoadingOlder(true);
    const page = await getJson<FeedPage>(`/feed/data?before=${encodeURIComponent(cursor)}`).catch(() => null);
    setLoadingOlder(false);
    if (!page) return setOffline(true);
    heightBeforeOlder.current = scroller.current?.scrollHeight ?? null;
    // What is on screen is newer than this page, so it wins where they overlap.
    latest.current = mergeThreads(page.threads, latest.current);
    setThreads(latest.current);
    setCursor(page.next_cursor);
  };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      if (document.visibilityState === "visible") await refresh();
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!focus || !el) return;
    document.getElementById(`m-${focus}`)?.scrollIntoView({ block: "center" });
    atBottom.current = isAtBottom(el);
  }, [focus]);

  // Keep the reader's place: at the bottom when they were there, or on the same message when older ones load above.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (heightBeforeOlder.current !== null) {
      el.scrollTop += el.scrollHeight - heightBeforeOlder.current;
      heightBeforeOlder.current = null;
    } else if (atBottom.current) toBottom();
  }, [threads, toBottom]);

  // Every refresh sets new threads, so this also runs a few seconds after he comes back to the window.
  useEffect(() => {
    markSeen();
    window.addEventListener("focus", markSeen);
    return () => window.removeEventListener("focus", markSeen);
  }, [threads, markSeen]);

  // The same when the keyboard opens or the composer grows.
  useEffect(() => {
    if (!scroller.current || !content.current) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) toBottom();
    });
    observer.observe(scroller.current);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [toBottom]);

  const sources = useMemo<Record<string, SuggestSource>>(
    () => ({
      "@": (q) => {
        const query = q.toLowerCase();
        return agents
          .filter((a) => a.handle.startsWith(query) || a.name.toLowerCase().includes(query))
          .map((a) => ({ insert: `@${a.handle}`, label: a.name, detail: `@${a.handle}` }));
      },
      ...linkSources,
    }),
    [agents],
  );

  const reply = (m: FeedMessage) => {
    setReplyTo(m);
    // An agent only hears about a reply that mentions it.
    if (m.author.kind === "agent" && !draft.includes(`@${m.author.handle}`)) setDraft(`@${m.author.handle} ${draft}`);
    input.current?.focus();
  };

  const send = async () => {
    if (!draft.trim() || sending) return;
    setSending(true);
    setError(null);
    const result = await postMessageAction({ body_md: draft, reply_to_id: replyTo?.id }).catch(() => ({ error: "That didn't send. Try again." }));
    setSending(false);
    if (result.error) return setError(result.error);
    setDraft("");
    setReplyTo(null);
    atBottom.current = true;
    setHasNew(false);
    await refresh();
  };

  return (
    <div
      style={keyboard ? { top: keyboard.top, height: keyboard.height, bottom: "auto" } : undefined}
      className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] top-0 flex flex-col px-4 pt-[calc(1rem+env(safe-area-inset-top))] md:static md:h-[calc(100dvh-7.75rem)] md:p-0"
    >
      <h1 className="text-2xl font-semibold tracking-tight">Feed</h1>
      {offline && (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-400">
          Can&apos;t reach Orchestra. Trying again.
        </p>
      )}

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          data-testid="feed"
          className="h-full overflow-y-auto overscroll-contain [overflow-anchor:none]"
          onScroll={(e) => {
            const el = e.currentTarget;
            atBottom.current = isAtBottom(el);
            if (atBottom.current) {
              setHasNew(false);
              markSeen();
            }
            if (el.scrollTop < 200) void loadOlder();
          }}
        >
          <div ref={content} className="pb-2 pt-3">
            {cursor && (
              <div className="text-center">
                <button type="button" className="btn-ghost" onClick={loadOlder} disabled={loadingOlder}>
                  {loadingOlder ? "Loading…" : "Load older messages"}
                </button>
              </div>
            )}
            {!threads.length && (
              <p className="mt-10 text-center text-sm text-zinc-500">
                {agents.length ? "No messages yet. Type @ to mention an agent." : "No messages yet. Add an agent in Settings, then mention it here."}
              </p>
            )}
            <ol className="space-y-5">
              {threads.map((t) => (
                <li key={t.message.id} data-testid="thread">
                  <MessageView message={t.message} onReply={reply} focused={t.message.id === focus} />
                  {t.replies.length > 0 && (
                    <ol className="mt-2 space-y-3 border-l-2 border-zinc-200 pl-4 dark:border-zinc-800" aria-label="Replies">
                      {t.replies.map((r) => (
                        <li key={r.id}>
                          <MessageView message={r} onReply={reply} focused={r.id === focus} />
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              ))}
            </ol>
          </div>
        </div>
        {hasNew && (
          <button type="button" onClick={toBottom} className="btn-primary absolute bottom-3 left-1/2 -translate-x-1/2 shadow-lg">
            New messages
          </button>
        )}
      </div>

      <form
        data-testid="composer"
        className="border-t border-zinc-200 py-3 dark:border-zinc-800 md:pb-0"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {replyTo && (
          <div className="mb-2 flex items-center justify-between gap-2 text-sm text-zinc-500">
            <span className="truncate">
              Replying to {replyTo.author.display_name}: {replyTo.body_md}
            </span>
            <button type="button" className="shrink-0 underline" onClick={() => setReplyTo(null)}>
              Cancel reply
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="mb-2 text-sm text-red-600">
            {error}
          </p>
        )}
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <SuggestTextarea
              ref={input}
              value={draft}
              onValueChange={setDraft}
              sources={sources}
              rows={2}
              maxLength={20_000}
              aria-label="Message"
              placeholder="Message. @ for an agent, # for a task or doc"
              className="input block max-h-40 w-full resize-none [field-sizing:content]"
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
          </div>
          <button className="btn-primary" disabled={sending || !draft.trim()}>
            Send
          </button>
        </div>
      </form>
    </div>
  );
}

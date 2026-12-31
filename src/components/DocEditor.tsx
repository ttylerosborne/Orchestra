"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveDocBodyAction, type SaveDocBodyResult } from "@/app/actions";
import { Markdown } from "@/components/Markdown";
import { MarkdownTextarea } from "@/components/MarkdownTextarea";
import type { RefMap } from "@/lib/refs";

const SAVE_AFTER_MS = 800;
/** After a break this long, the next change starts a new history entry. */
const NEW_ENTRY_AFTER_MS = 10 * 60_000;

type Saved = { body: string; hash: string };
type Conflict = Extract<SaveDocBodyResult, { ok: false }>;

export function DocEditor({ docId, body, bodyHash, refs }: { docId: string; body: string; bodyHash: string; refs: RefMap }) {
  const [editing, setEditing] = useState(body.trim() === "");
  const [value, setValue] = useState(body);
  const [saved, setSaved] = useState<Saved>({ body, hash: bodyHash });
  const [status, setStatus] = useState<"idle" | "saving" | "error">("idle");
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const dirty = value !== saved.body;

  // The page sent a newer body (for example after a restore). Take it, unless there is unsaved typing.
  // In that case the next save finds the conflict and asks.
  const [seenHash, setSeenHash] = useState(bodyHash);
  if (bodyHash !== seenHash) {
    setSeenHash(bodyHash);
    if (!dirty && bodyHash !== saved.hash) {
      setValue(body);
      setSaved({ body, hash: bodyHash });
    }
  }

  // Saves run one after another, each starting from what the one before it left behind.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const base = useRef(bodyHash);
  const entry = useRef<{ id: number | null; at: number }>({ id: null, at: 0 });
  useEffect(() => {
    base.current = saved.hash;
  }, [saved.hash]);

  const save = useCallback(
    (text: string) => {
      queue.current = queue.current.then(async () => {
        setStatus("saving");
        try {
          const editId = Date.now() - entry.current.at < NEW_ENTRY_AFTER_MS ? entry.current.id : null;
          const result = await saveDocBodyAction(docId, { body_md: text, base_hash: base.current, edit_id: editId });
          if (result.ok) {
            base.current = result.body_hash;
            entry.current = { id: result.edit_id, at: Date.now() };
            setSaved({ body: text, hash: result.body_hash });
          } else {
            setConflict(result);
          }
          setStatus("idle");
        } catch {
          setStatus("error");
        }
      });
      return queue.current;
    },
    [docId],
  );

  useEffect(() => {
    if (!dirty || conflict || status !== "idle") return;
    const timer = setTimeout(() => save(value), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [dirty, conflict, status, value, save]);

  // Leaving the page or switching apps saves right away.
  const flush = useRef(() => {});
  useEffect(() => {
    flush.current = () => {
      if (dirty && !conflict) void save(value);
    };
  }, [dirty, conflict, value, save]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush.current();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      flush.current();
    };
  }, []);

  function done() {
    flush.current();
    // The next sitting gets its own history entry.
    void queue.current.then(() => {
      entry.current = { id: null, at: 0 };
    });
    setEditing(false);
  }

  function keepMine(c: Conflict) {
    base.current = c.body_hash;
    entry.current = { id: null, at: 0 };
    setConflict(null);
    void save(value);
  }

  function takeTheirs(c: Conflict) {
    entry.current = { id: null, at: 0 };
    setValue(c.body_md);
    setSaved({ body: c.body_md, hash: c.body_hash });
    setConflict(null);
  }

  const label = conflict ? "Not saved" : status === "error" ? "Couldn't save" : dirty || status === "saving" ? "Saving..." : "Saved";

  return (
    <div data-unsaved={dirty || undefined}>
      <div className="mb-2 flex items-center gap-2">
        {editing ? (
          <button type="button" className="btn-primary" onClick={done} disabled={conflict !== null}>
            Done
          </button>
        ) : (
          <button type="button" className="btn-ghost" onClick={() => setEditing(true)}>
            Edit doc
          </button>
        )}
        <span role="status" className="text-sm text-zinc-500" data-testid="save-status">
          {editing || label !== "Saved" ? label : ""}
        </span>
        {status === "error" && (
          <button type="button" className="btn-ghost" onClick={() => save(value)}>
            Try again
          </button>
        )}
      </div>

      {conflict && (
        <div role="alert" className="card mb-3 text-sm">
          <p>{conflict.changed_by} changed this doc while you were writing. Which version do you want?</p>
          <p className="mt-1 text-zinc-500">If you keep yours, theirs stays in History. If you use theirs, what you just typed is gone.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => keepMine(conflict)}>
              Keep mine
            </button>
            <button type="button" className="btn-ghost" onClick={() => takeTheirs(conflict)}>
              Use theirs
            </button>
          </div>
        </div>
      )}

      {editing ? (
        <MarkdownTextarea
          aria-label="Doc body"
          value={value}
          onValueChange={(v) => {
            setValue(v);
            if (status === "error") setStatus("idle");
          }}
          maxLength={200_000}
          placeholder="Write in markdown. It saves as you type. # links a task or doc"
          className="min-h-[60vh]"
        />
      ) : (
        <div data-testid="doc-view">{value.trim() ? <Markdown refs={refs}>{value}</Markdown> : <p className="text-sm text-zinc-500">This doc is empty.</p>}</div>
      )}
    </div>
  );
}

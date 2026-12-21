"use client";

import { useState } from "react";
import { updateTaskAction } from "@/app/actions";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function NotesEditor({ taskId, initial }: { taskId: string; initial: string }) {
  const [editing, setEditing] = useState(initial.trim() === "");
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const dirty = value !== saved;

  if (!editing) {
    return (
      <div>
        <div className="prose-orc rounded-lg border border-transparent p-1" data-testid="notes-view">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{saved}</ReactMarkdown>
        </div>
        <button type="button" className="btn-ghost mt-2" onClick={() => setEditing(true)}>
          Edit notes
        </button>
      </div>
    );
  }

  return (
    <form
      action={async (fd) => {
        await updateTaskAction(fd);
        setSaved(value);
        if (value.trim() !== "") setEditing(false);
      }}
      className="space-y-2"
    >
      <input type="hidden" name="id" value={taskId} />
      <textarea
        name="notes_md"
        aria-label="Notes"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={8}
        placeholder="Notes (markdown)"
        className="input min-h-40 w-full font-mono text-sm"
      />
      <div className="flex gap-2">
        <button type="submit" className="btn-primary" disabled={!dirty && saved.trim() !== ""}>
          Save notes
        </button>
        {saved.trim() !== "" && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setValue(saved);
              setEditing(false);
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

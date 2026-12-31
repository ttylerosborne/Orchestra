"use client";

import { useState } from "react";
import { updateTaskAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { Markdown } from "@/components/Markdown";
import { MarkdownTextarea } from "@/components/MarkdownTextarea";
import type { RefMap } from "@/lib/refs";

export function NotesEditor({ taskId, initial, refs }: { taskId: string; initial: string; refs: RefMap }) {
  const [editing, setEditing] = useState(initial.trim() === "");
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const dirty = value !== saved;

  if (!editing) {
    return (
      <div>
        <div className="rounded-lg border border-transparent p-1" data-testid="notes-view">
          <Markdown refs={refs}>{saved}</Markdown>
        </div>
        <button type="button" className="btn-ghost mt-2" onClick={() => setEditing(true)}>
          Edit notes
        </button>
      </div>
    );
  }

  return (
    <ActionForm
      action={updateTaskAction}
      data-unsaved={dirty || undefined}
      onSaved={() => {
        setSaved(value);
        if (value.trim() !== "") setEditing(false);
      }}
      className="space-y-2"
    >
      <input type="hidden" name="id" value={taskId} />
      <MarkdownTextarea name="notes_md" aria-label="Notes" value={value} onValueChange={setValue} rows={8} placeholder="Notes (markdown). # links a task or doc" className="min-h-40" />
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
    </ActionForm>
  );
}

"use client";

import { useState } from "react";
import { addCommentAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { SuggestTextarea } from "@/components/SuggestTextarea";
import { linkSources } from "@/lib/link-suggestions";

export function CommentForm({ taskId }: { taskId: string }) {
  const [body, setBody] = useState("");
  return (
    <ActionForm
      action={addCommentAction}
      data-unsaved={body.trim() ? true : undefined}
      onSaved={() => setBody("")}
      className="mt-3 space-y-2"
    >
      <input type="hidden" name="task_id" value={taskId} />
      <SuggestTextarea
        name="body_md"
        required
        rows={3}
        aria-label="New comment"
        placeholder="Write a comment (markdown). # links a task or doc"
        className="input w-full"
        value={body}
        onValueChange={setBody}
        sources={linkSources}
      />
      <button className="btn-primary">Comment</button>
    </ActionForm>
  );
}

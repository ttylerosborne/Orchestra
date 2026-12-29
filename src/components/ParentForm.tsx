"use client";

import { useActionState } from "react";
import { setParentAction } from "@/app/actions";
import { withConnectionError } from "@/lib/connection";

const save = withConnectionError(setParentAction);

/** Turns a subtask into a normal task, or a normal task into a subtask of another one in the same list. */
export function ParentForm({
  taskId,
  isSubtask,
  candidates,
}: {
  taskId: string;
  isSubtask: boolean;
  candidates: { id: string; title: string }[];
}) {
  const [state, action, pending] = useActionState(save, undefined);
  if (!isSubtask && !candidates.length) return <p className="text-zinc-500">Add another task to this list to make this one its subtask.</p>;
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={taskId} />
      {isSubtask ? (
        <button className="btn-ghost" disabled={pending}>
          Make this a normal task
        </button>
      ) : (
        <div className="flex gap-2">
          <select name="parent_id" required aria-label="Parent task" defaultValue="" className="input min-w-0 flex-1">
            <option value="" disabled>
              Make this a subtask of...
            </option>
            {candidates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          <button className="btn-primary" disabled={pending}>
            Move
          </button>
        </div>
      )}
      {state?.error && (
        <p role="alert" className="text-red-600">
          {state.error}
        </p>
      )}
    </form>
  );
}

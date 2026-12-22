"use client";

import { useActionState } from "react";
import { restoreTaskAction } from "@/app/actions";

export function RestoreForm({ id, title }: { id: string; title: string }) {
  const [state, action, pending] = useActionState(restoreTaskAction, undefined);
  return (
    <form action={action} className="contents">
      <input type="hidden" name="id" value={id} />
      <button className="btn-ghost" aria-label={`Restore "${title}"`} disabled={pending}>
        Restore
      </button>
      {state?.error && (
        <p role="alert" className="w-full text-sm text-red-600">
          {state.error}
        </p>
      )}
    </form>
  );
}

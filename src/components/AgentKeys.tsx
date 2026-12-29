"use client";

import { useActionState } from "react";
import { saveAgentKeyExpiryAction } from "@/app/actions";

/** The last day a key works. An empty date means it has no end. */
export function AgentKeyExpiryForm({ id, lastDay, today }: { id: string; lastDay: string | null; today: string }) {
  const [state, action, pending] = useActionState(saveAgentKeyExpiryAction, undefined);
  return (
    <form action={action} className="mt-2 flex flex-wrap items-end gap-3">
      <input type="hidden" name="id" value={id} />
      <label className="flex flex-col gap-1 text-xs text-zinc-500">
        Key works through (empty: no end)
        <input key={lastDay} name="last_day" type="date" min={today} defaultValue={lastDay ?? ""} className="input" />
      </label>
      <button className="btn-ghost" disabled={pending}>
        Save date
      </button>
      {state && (
        <p role="status" className={`text-sm ${state.error ? "text-red-600" : "text-zinc-500"}`}>
          {state.error ?? "Saved"}
        </p>
      )}
    </form>
  );
}

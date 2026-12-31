"use client";

import { startTransition, useActionState } from "react";
import { saveAgentKeyExpiryAction } from "@/app/actions";
import { withConnectionError } from "@/lib/connection";

const saveExpiry = withConnectionError(saveAgentKeyExpiryAction);

/** The last day a key works. A key without one never ends. */
export function AgentKeyExpiryForm({ id, lastDay, today }: { id: string; lastDay: string | null; today: string }) {
  const [state, action, pending] = useActionState(saveExpiry, undefined);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        // React empties a form after its action, also when that failed. This way the date that was picked stays.
        e.preventDefault();
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => action(fd));
      }}
      className="mt-2 flex flex-wrap items-end gap-3"
    >
      <input type="hidden" name="id" value={id} />
      <label className="flex flex-col gap-1 text-xs text-zinc-500">
        Key works through
        <input key={lastDay} name="last_day" type="date" required min={today} max="2099-12-31" defaultValue={lastDay ?? ""} className="input" />
      </label>
      <button className="btn-ghost" disabled={pending}>
        Save date
      </button>
      {lastDay && (
        // An iPhone's date picker has no easy way to empty the field, so this has its own button.
        <button className="btn-ghost" name="no_end" value="true" formNoValidate disabled={pending}>
          Take date off
        </button>
      )}
      {state && (
        <p role="status" className={`text-sm ${state.error ? "text-red-600" : "text-zinc-500"}`}>
          {state.error ?? "Saved"}
        </p>
      )}
    </form>
  );
}

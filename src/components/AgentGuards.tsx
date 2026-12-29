"use client";

import { startTransition, useActionState } from "react";
import { saveAgentLimitsAction, setAgentsPausedAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { withConnectionError } from "@/lib/connection";

const saveLimits = withConnectionError(saveAgentLimitsAction);

export function PauseAgents({ paused }: { paused: boolean }) {
  return (
    <ActionForm
      action={setAgentsPausedAction}
      data-testid="pause-agents"
      className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm ${
        paused ? "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950" : "border-zinc-200 dark:border-zinc-800"
      }`}
    >
      <input type="hidden" name="paused" value={String(!paused)} />
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-medium">{paused ? "All agents are paused" : "Agents can be triggered"}</p>
        <p className="text-zinc-500">
          {paused
            ? "New mentions are posted but held, and wake nobody. Mention the agent again after you resume. Ones from before the pause wait and go out then."
            : "Pausing stops every mention from waking an agent, yours included, by webhook or through its inbox."}
        </p>
      </div>
      <button className={paused ? "btn-primary" : "btn-danger"}>{paused ? "Resume agents" : "Pause all agents"}</button>
    </ActionForm>
  );
}

export function AgentLimitsForm({ id, posts, triggers }: { id: string; posts: number; triggers: number }) {
  const [state, action, pending] = useActionState(saveLimits, undefined);
  const field = (name: string, label: string, value: number) => (
    <label className="flex flex-col gap-1 text-xs text-zinc-500">
      {label}
      <input name={name} type="number" inputMode="numeric" min={1} max={1000} required defaultValue={value} className="input w-28" />
    </label>
  );
  return (
    <form
      action={action}
      onSubmit={(e) => {
        // React empties a form after its action, also when that failed. This way what was typed stays.
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
      className="mt-2 flex flex-wrap items-end gap-3">
      <input type="hidden" name="id" value={id} />
      {field("posts_per_hour", "Posts per hour", posts)}
      {field("triggers_per_hour", "Triggers per hour", triggers)}
      <button className="btn-ghost" disabled={pending}>
        Save limits
      </button>
      {state && (
        <p role="status" className={`text-sm ${state.error ? "text-red-600" : "text-zinc-500"}`}>
          {state.error ?? "Saved"}
        </p>
      )}
    </form>
  );
}

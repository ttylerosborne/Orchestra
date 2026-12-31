"use client";

import { startTransition, useActionState, useState } from "react";
import { createAgentAction, rotateAgentKeyAction } from "@/app/actions";
import { withConnectionError } from "@/lib/connection";

const create = withConnectionError(createAgentAction);
const rotate = withConnectionError(rotateAgentKeyAction);

function KeyReveal({ handle, apiKey }: { handle: string; apiKey: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950" role="status">
      <p className="font-medium">Key for @{handle}. Copy it now; it won&apos;t be shown again.</p>
      <div className="mt-2 flex gap-2">
        <code data-testid="new-api-key" className="flex-1 break-all rounded bg-white px-2 py-1 font-mono text-xs dark:bg-zinc-900">
          {apiKey}
        </code>
        <button
          type="button"
          className="btn-ghost"
          onClick={async () => {
            await navigator.clipboard.writeText(apiKey);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

export function CreateAgentForm() {
  const [state, action, pending] = useActionState(create, undefined);
  return (
    <div>
      {/* A new key means it worked, and starts the form over. */}
      <form
        key={state?.key}
        action={action}
        onSubmit={(e) => {
          // React empties a form after its action, also when that failed. This way what was typed stays.
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => action(fd));
        }}
        className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input name="display_name" required placeholder="Name (e.g. Claude)" aria-label="Agent name" className="input" />
        <input name="handle" required placeholder="Handle (e.g. claude)" aria-label="Agent handle" className="input" autoCapitalize="none" />
        <button className="btn-primary" disabled={pending}>
          Add agent
        </button>
      </form>
      {state?.error && <p className="mt-2 text-sm text-red-600">{state.error}</p>}
      {state?.key && state.handle && <KeyReveal handle={state.handle} apiKey={state.key} />}
    </div>
  );
}

export function RotateKeyForm({ id, handle }: { id: string; handle: string }) {
  const [state, action, pending] = useActionState(rotate, undefined);
  return (
    <div>
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="handle" value={handle} />
        <button className="btn-ghost" disabled={pending}>
          New key
        </button>
      </form>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.key && <KeyReveal handle={handle} apiKey={state.key} />}
    </div>
  );
}

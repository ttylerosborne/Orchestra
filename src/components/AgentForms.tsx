"use client";

import { startTransition, useActionState, useSyncExternalStore } from "react";
import { CopyButton } from "@/components/CopyButton";
import { createAgentAction, rotateAgentKeyAction } from "@/app/actions";
import { withConnectionError } from "@/lib/connection";

const create = withConnectionError(createAgentAction);
const rotate = withConnectionError(rotateAgentKeyAction);

const never = () => () => {};

/** `replaced` is true when the agent had a key before. Claude Code won't overwrite a server it already has. */
function KeyReveal({ handle, apiKey, replaced = false }: { handle: string; apiKey: string; replaced?: boolean }) {
  // The server renders this file too, and it has no window.
  const origin = useSyncExternalStore(never, () => window.location.origin, () => "https://<this site>");
  const mcp = `${origin}/api/mcp`;
  const command = `${replaced ? "claude mcp remove --scope user orchestra; " : ""}claude mcp add --transport http --scope user orchestra ${mcp} --header "Authorization: Bearer ${apiKey}"`;
  return (
    <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950" role="status">
      <p className="font-medium">Key for @{handle}. Copy it now; it won&apos;t be shown again.</p>
      <div className="mt-2 flex gap-2">
        <code data-testid="new-api-key" className="flex-1 break-all rounded bg-white px-2 py-1 font-mono text-xs dark:bg-zinc-900">
          {apiKey}
        </code>
        <CopyButton text={apiKey} label="Copy" />
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer py-2 touch:py-3">Connect Claude with this key</summary>
        <p>Claude Code: run this in Terminal, once.</p>
        <div className="mt-1 flex gap-2">
          <code data-testid="claude-code-command" className="flex-1 break-all rounded bg-white px-2 py-1 font-mono text-xs dark:bg-zinc-900">
            {command}
          </code>
          <CopyButton text={command} label="Copy command" />
        </div>
        <p className="mt-2">
          Claude Desktop, the iPhone app and routines: at{" "}
          <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer" className="underline">
            claude.ai/customize/connectors
          </a>{" "}
          add a custom connector named Orchestra with the address <code className="break-all font-mono text-xs">{mcp}</code>. Choose API key as the sign-in, paste the key, and send it as
          Authorization: Bearer.
        </p>
      </details>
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
      {state?.key && <KeyReveal handle={handle} apiKey={state.key} replaced />}
    </div>
  );
}

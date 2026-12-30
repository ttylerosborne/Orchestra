"use client";

import { useActionState, useSyncExternalStore } from "react";
import { CopyButton } from "@/components/CopyButton";
import { createAgentAction, rotateAgentKeyAction } from "@/app/actions";

const never = () => () => {};

/** `replaced` is true when the agent had a key before. Claude Code won't overwrite a server it already has. */
function KeyReveal({ handle, apiKey, replaced = false }: { handle: string; apiKey: string; replaced?: boolean }) {
  // A form sent before the page's code has loaded is answered by the server, which has no window. The key must show even then.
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
        <summary className="cursor-pointer py-2">Connect Claude with this key</summary>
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
  const [state, action, pending] = useActionState(createAgentAction, undefined);
  return (
    <div>
      <form action={action} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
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
  const [state, action, pending] = useActionState(rotateAgentKeyAction, undefined);
  return (
    <div>
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="handle" value={handle} />
        <button className="btn-ghost" disabled={pending}>
          New key
        </button>
      </form>
      {state?.key && <KeyReveal handle={handle} apiKey={state.key} replaced />}
    </div>
  );
}

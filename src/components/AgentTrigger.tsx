"use client";

import { useActionState, useState, useTransition } from "react";
import { saveAgentTriggerAction, sendTestWebhookAction, setAgentPausedAction, webhookSecretAction, type TestResult } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { withConnectionError } from "@/lib/connection";
import type { TriggerMode } from "@/lib/schemas";

const MODES: Record<TriggerMode, { label: string; help: string }> = {
  webhook: { label: "Webhook", help: "Orchestra sends each new mention to the agent's address straight away. Earlier ones stay in its inbox." },
  poll: { label: "Poll", help: "The agent checks its inbox by itself, on its own schedule." },
  manual: { label: "Manual", help: "Nothing starts the agent. It reads its inbox when you run it." },
};

const saveTrigger = withConnectionError(saveAgentTriggerAction);

const FAILED = "That didn't work. Try again.";

export function PauseAgentButton({ id, paused }: { id: string; paused: boolean }) {
  return (
    <ActionForm action={setAgentPausedAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="paused" value={String(!paused)} />
      <button className="btn-ghost">{paused ? "Resume" : "Pause"}</button>
    </ActionForm>
  );
}

function Secret({ id }: { id: string }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, start] = useTransition();
  const load = (replace: boolean) =>
    start(async () => {
      const result = await webhookSecretAction(id, replace).catch(() => ({ error: FAILED }));
      setAsking(false);
      if ("error" in result) {
        // The new one may have been saved even though the answer got lost, so don't leave the old one on screen.
        setSecret(null);
        return setError(replace ? "The secret may have changed. Press Show to see the current one." : result.error);
      }
      setError(null);
      setSecret(result.secret);
    });
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-sm">Signing secret</span>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => (secret ? setSecret(null) : load(false))}>
          {secret ? "Hide" : "Show"}
        </button>
        {!asking && (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setAsking(true)}>
            New secret
          </button>
        )}
      </div>
      {asking && (
        <div className="flex flex-wrap items-center gap-1 text-sm">
          <span>The old one stops working right away.</span>
          <button type="button" className="btn-danger" disabled={busy} onClick={() => load(true)}>
            Replace secret
          </button>
          <button type="button" className="btn-ghost" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </div>
      )}
      {secret && (
        <code data-testid="webhook-secret" className="block break-all rounded bg-zinc-100 px-2 py-1 font-mono text-xs dark:bg-zinc-800">
          {secret}
        </code>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

function SendTest({ id, paused }: { id: string; paused: boolean }) {
  const [result, setResult] = useState<TestResult | null>(null);
  const [busy, start] = useTransition();
  const time = result && "ms" in result ? (result.ms < 1000 ? `${result.ms} ms` : `${(result.ms / 1000).toFixed(1)} seconds`) : null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      <button
        type="button"
        className="btn-ghost"
        disabled={busy}
        onClick={() =>
          start(async () => {
            setResult(null);
            setResult(await sendTestWebhookAction(id).catch(() => ({ error: FAILED })));
          })
        }
      >
        {busy ? "Sending…" : "Send test"}
      </button>
      {result && (
        <p role="status" className={"ok" in result && result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}>
          {"ok" in result && result.ok ? `It worked: status ${result.status} in ${time}${paused ? ". Mentions are not sent while it is paused" : ""}` : `Failed: ${result.error}${time ? `, after ${time}` : ""}`}
        </p>
      )}
    </div>
  );
}

/** `saved` is what the database has. The secret and the test belong to that, not to what is being typed. */
export function AgentTriggerForm({ id, handle, saved, paused }: { id: string; handle: string; saved: { mode: TriggerMode; url: string | null }; paused: boolean }) {
  const [state, action, pending] = useActionState(saveTrigger, undefined);
  const [mode, setMode] = useState(saved.mode);
  const [url, setUrl] = useState(saved.url ?? "");
  const changed = mode !== saved.mode || (mode === "webhook" && url.trim() !== saved.url);
  return (
    <div className="mt-2">
      {/* Outside the form, because React resets a form after its action, which would put the choice back to the old one. */}
      <div role="radiogroup" aria-label={`How @${handle} gets triggered`} className="flex flex-wrap gap-4">
        {(Object.keys(MODES) as TriggerMode[]).map((m) => (
          <label key={m} className="flex min-h-11 min-w-11 items-center gap-2 text-sm">
            <input type="radio" name={`mode-${id}`} checked={mode === m} onChange={() => setMode(m)} />
            {MODES[m].label}
          </label>
        ))}
      </div>
      <p className="text-sm text-zinc-500">{MODES[mode].help}</p>
      <form action={action} className="mt-2 space-y-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="trigger_mode" value={mode} />
        {mode === "webhook" && (
          <label className="flex flex-col gap-1 text-xs text-zinc-500">
            Webhook address
            <input
              name="webhook_url"
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="input"
            />
          </label>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-ghost" disabled={pending || !changed}>
            Save trigger
          </button>
          {state && !pending && (state.error || !changed) && (
            <p role="status" className={`text-sm ${state.error ? "text-red-600" : "text-zinc-500"}`}>
              {state.error ?? "Saved"}
            </p>
          )}
        </div>
      </form>
      {saved.mode === "webhook" && saved.url && !changed && (
        <>
          <Secret id={id} />
          <SendTest id={id} paused={paused} />
        </>
      )}
    </div>
  );
}

"use client";

import { useActionState, useState, useTransition } from "react";
import { saveAgentTriggerAction, sendTestTriggerAction, setAgentPausedAction, webhookSecretAction, type TestResult } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { CopyButton } from "@/components/CopyButton";
import { withConnectionError } from "@/lib/connection";
import { routinePrompt } from "@/lib/routine-prompt";
import type { TriggerMode } from "@/lib/schemas";

const MODES: Record<TriggerMode, { label: string; help: string }> = {
  webhook: { label: "Webhook", help: "Orchestra sends each new mention to the agent's address straight away. Earlier ones stay in its inbox." },
  routine: { label: "Claude routine", help: "Each new mention starts a Claude Code routine on your own Claude plan. It reads the mention, does the work and answers in the feed." },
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

/** Hidden until asked for, because it is only needed while making the routine. */
function RoutineSetup({ handle }: { handle: string }) {
  const prompt = routinePrompt(handle);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer py-2 touch:py-3">Instructions for the routine</summary>
      <p className="text-zinc-500">
        Make a routine at{" "}
        <a href="https://claude.ai/code/routines" target="_blank" rel="noreferrer" className="underline">
          claude.ai/code/routines
        </a>{" "}
        with an API trigger and the Orchestra connector, and paste this in as its prompt.{" "}
        <a href="https://github.com/ttylerosborne/orchestra/blob/main/docs/agents/claude.md" target="_blank" rel="noreferrer" className="underline">
          All the steps
        </a>
      </p>
      <CopyButton text={prompt} label="Copy instructions" />
      <pre data-testid="routine-prompt" tabIndex={0} role="region" aria-label="Instructions for the routine" className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded bg-zinc-100 px-2 py-1 font-mono text-xs dark:bg-zinc-800">
        {prompt}
      </pre>
    </details>
  );
}

function SendTest({ id, paused, routine }: { id: string; paused: boolean; routine: boolean }) {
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
            setResult(await sendTestTriggerAction(id).catch(() => ({ error: FAILED })));
          })
        }
      >
        {routine ? (busy ? "Starting…" : "Start a test run") : busy ? "Sending…" : "Send test"}
      </button>
      {result && (
        <p role="status" className={"ok" in result && result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}>
          {"ok" in result && result.ok ? `${routine ? "It worked: the run started" : `It worked: status ${result.status}`} in ${time}${paused ? ". Mentions are not sent while it is paused" : ""}` : `Failed: ${result.error}${time ? `, after ${time}` : ""}`}
        </p>
      )}
      {result && "ok" in result && result.run_url && (
        <a href={result.run_url} target="_blank" rel="noreferrer" className="btn-ghost underline">
          Open the run
        </a>
      )}
      {routine && !result && <p className="text-zinc-500">A test uses a little of your Claude usage and changes nothing.</p>}
    </div>
  );
}

/** `saved` is what the database has. The secret and the test belong to that, not to what is being typed. */
export function AgentTriggerForm({ id, handle, saved, paused }: { id: string; handle: string; saved: { mode: TriggerMode; url: string | null; routineUrl: string | null; hasToken: boolean }; paused: boolean }) {
  const [token, setToken] = useState("");
  const [state, action, pending] = useActionState(async (prev: { error?: string } | undefined, fd: FormData) => {
    const result = await saveTrigger(prev, fd);
    if (!result.error) setToken(""); // saved, and never shown again
    return result;
  }, undefined);
  const [mode, setMode] = useState(saved.mode);
  const [url, setUrl] = useState(saved.url ?? "");
  const [routineUrl, setRoutineUrl] = useState(saved.routineUrl ?? "");
  const newRoutine = routineUrl.trim() !== saved.routineUrl;
  const changed = mode !== saved.mode || (mode === "webhook" && url.trim() !== saved.url) || (mode === "routine" && (newRoutine || token !== ""));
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
        {mode === "routine" && (
          <>
            <RoutineSetup handle={handle} />
            <label className="flex flex-col gap-1 text-xs text-zinc-500">
              Fire URL
              <input
                name="routine_url"
                type="url"
                required
                value={routineUrl}
                onChange={(e) => setRoutineUrl(e.target.value)}
                placeholder="https://api.anthropic.com/v1/claude_code/routines/..."
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="input"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-zinc-500">
              Token
              <input
                name="routine_token"
                type="password"
                required={newRoutine || !saved.hasToken}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={newRoutine || !saved.hasToken ? "sk-ant-..." : "Saved. Paste a new one to replace it"}
                autoComplete="off"
                className="input"
              />
            </label>
          </>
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
          <SendTest id={id} paused={paused} routine={false} />
        </>
      )}
      {saved.mode === "routine" && !changed && <SendTest id={id} paused={paused} routine />}
    </div>
  );
}

"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { answerAppAction } from "@/app/actions";
import { OFFLINE_NOT_SAVED } from "@/lib/connection";

type Props = { appName: string; host: string; query: string; agents: { id: string; name: string; handle: string }[] };

const never = () => () => {};

/** Yes or no to an app that wants in, and which agent it works as. */
export function ConnectApp({ appName, host, query, agents }: Props) {
  const [agent, setAgent] = useState(agents.length === 1 ? agents[0].id : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [leaving, setLeaving] = useState(false);
  const answer = (agentId: string | null) =>
    start(async () => {
      setError(null);
      const result = await answerAppAction(query, agentId).catch(() => ({ error: navigator.onLine ? "That didn't work. Reload this page and try again." : OFFLINE_NOT_SAVED }));
      if ("error" in result) return setError(result.error);
      // Not a server redirect: the page's security policy only lets forms go to Orchestra itself.
      setLeaving(true);
      window.location.assign(result.url);
    });
  // Before the page's script runs, a press would submit an empty form and lose the request, so the buttons wait for it.
  const ready = useSyncExternalStore(never, () => true, () => false);
  const off = busy || leaving;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        answer(agent);
      }}
    >
      <h1 className="mb-2 text-2xl">Connect {appName}?</h1>
      <p>
        It wants to use Orchestra. You will be sent back to <strong>{host}</strong>.
      </p>
      <p className="mt-2 text-sm text-zinc-500">
        It can read everything here, and add and change tasks, docs and messages. Only connect it if you started this yourself just now. You can disconnect it in Settings.
      </p>
      {agents.length ? (
        <label className="mt-4 block text-sm">
          Work as
          <select className="input mt-1 w-full" required value={agent} onChange={(e) => setAgent(e.target.value)}>
            <option value="" disabled>
              Pick an agent
            </option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} (@{a.handle})
              </option>
            ))}
          </select>
          <span className="mt-1 block text-zinc-500">What it changes shows under this name.</span>
        </label>
      ) : (
        <p className="mt-4 text-sm">
          It needs an agent to work as, and there are none yet. <a className="underline" href="/settings" target="_blank">Add one in Settings</a>, then reload this page.
        </p>
      )}
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      <div className="mt-5 flex gap-2">
        <button className="btn-primary flex-1 py-2.5" disabled={!ready || off || !agents.length}>
          {off ? "One moment…" : "Connect"}
        </button>
        <button type="button" className="btn-ghost" disabled={!ready || off} onClick={() => answer(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

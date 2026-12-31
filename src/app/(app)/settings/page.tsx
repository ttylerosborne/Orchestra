import { disconnectAppAction, revokeAgentKeysAction, revokeOwnerDeviceAction, signOutEverywhereAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { cookies } from "next/headers";
import Link from "next/link";
import { ColorPicker } from "@/components/ColorPicker";
import { requireOwner } from "@/lib/auth";
import { COLORS_COOKIE, colorSet } from "@/lib/colors";
import { CreateAgentForm, RotateKeyForm } from "@/components/AgentForms";
import { AgentKeyExpiryForm } from "@/components/AgentKeys";
import { AgentLimitsForm, PauseAgents } from "@/components/AgentGuards";
import { AgentTriggerForm, PauseAgentButton } from "@/components/AgentTrigger";
import { Notifications, SignOut } from "@/components/Notifications";
import { KeyHistory } from "@/components/KeyHistory";
import { StatusPanel } from "@/components/StatusPanel";
import { UsageBar } from "@/components/UsageBar";
import { formatDue, formatTimestamp, todayInOwnerTz } from "@/lib/dates";
import { oauthClient } from "@/lib/oauth";
import { signInWarnings } from "@/lib/sign-in-checks";
import { DEVICE_IDLE_DAYS, REQUESTS_PER_HOUR, agentKeyHistory, agentsPaused, appHistory, getGuide, getHealth, getNotificationSettings, getUsage, listAgents, listAppConnections, listOwnerDevices, listPushDevices, pushPublicKey, type AgentSettings } from "@/lib/repo";

export const metadata = { title: "Settings" };

const MODE = { webhook: "Webhook", routine: "Claude routine", poll: "Poll", manual: "Manual" };

function lastDelivery({ last_delivery: d, trigger_mode }: AgentSettings): string {
  // It can be from before a switch to the routine, so these words fit a webhook too.
  const routine = trigger_mode === "routine";
  if (!d) return routine ? "not triggered yet" : "no webhook sent yet";
  const at = formatTimestamp(d.at);
  if (d.status === "delivered") return routine ? `last triggered ${at}` : `last webhook delivered ${at}`;
  if (d.status === "pending" && !d.error) return routine ? "a run is waiting to start" : "a webhook is waiting to be sent";
  return `${routine ? "last trigger failed" : "last webhook failed"} ${at} (${d.error ?? "it could not be finished"})`;
}

export default async function SettingsPage() {
  await requireOwner();
  const [agents, usage, paused, keyHistory, guide, health, notifications, devices, publicKey, signedIn, apps, appEvents] = await Promise.all([
    listAgents(),
    getUsage(),
    agentsPaused(),
    agentKeyHistory(),
    getGuide(),
    getHealth().catch(() => null), // pausing and revoking agents has to work even if the status doesn't
    getNotificationSettings(),
    listPushDevices(),
    pushPublicKey(),
    listOwnerDevices(),
    listAppConnections(),
    appHistory(),
  ]);
  const today = todayInOwnerTz();
  const warnings = signInWarnings();
  const colors = colorSet((await cookies()).get(COLORS_COOKIE)?.value).id;
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Agents & settings</h1>

      <section className="mt-6">
        <h2 className="section-title">Agents</h2>
        <p className="mb-3 text-sm text-zinc-500">
          Each agent gets its own API key. Everything it changes is recorded under its name.
        </p>
        <PauseAgents paused={paused} />
        <p className="mb-1 text-sm text-zinc-500">
          Two agents can wake each other 3 times an hour, and a chain of agent replies stops after 3. Mentioning one of them starts the count again. Each agent also has hourly limits: how many
          messages it can post, and how many mentions from other agents can wake it. Your own mentions always get through unless agents are paused.
          An agent can ask you {REQUESTS_PER_HOUR} questions an hour. While it is paused, what it asks or writes still shows up here, but doesn&apos;t send you a notification.
        </p>
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {agents.map((a) => (
            <li key={a.id} className="py-3" data-testid="agent-row">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium">{a.display_name}</span> <span className="text-zinc-500">@{a.handle}</span>
                  <div className="text-xs text-zinc-500">
                    {a.key_prefix ? (
                      <>
                        Key {a.key_prefix}… · {a.last_used_at ? `last used ${formatTimestamp(a.last_used_at)}` : "never used"}
                        {a.key_expired ? (
                          <strong className="text-amber-700 dark:text-amber-400"> · Expired: it stopped working after {formatDue(a.key_last_day!, today)}. Make a new key, or pick a later day.</strong>
                        ) : (
                          a.key_last_day && ` · works through ${formatDue(a.key_last_day, today)}`
                        )}
                      </>
                    ) : (
                      "No active key"
                    )}
                  </div>
                  <div className="text-xs text-zinc-500" data-testid="agent-trigger">
                    {a.paused && <strong className="text-amber-700 dark:text-amber-400">Paused: it is not triggered and can&apos;t trigger others. Mentions made now are not sent later. </strong>}
                    {MODE[a.trigger_mode]} · {(a.trigger_mode === "webhook" || a.trigger_mode === "routine") && <>{lastDelivery(a)} · </>}
                    {a.trigger_mode === "routine" && a.last_delivery?.run_url && (
                      <>
                        <a href={a.last_delivery.run_url} target="_blank" rel="noreferrer" className="underline">
                          Open that run
                        </a>{" "}
                        ·{" "}
                      </>
                    )}
                    {a.last_inbox_at ? `last checked its inbox ${formatTimestamp(a.last_inbox_at)}` : "never checked its inbox"}
                  </div>
                </div>
                <div className="flex gap-1">
                  <PauseAgentButton id={a.id} paused={a.paused} />
                  {a.key_prefix && (
                    <ActionForm action={revokeAgentKeysAction}>
                      <input type="hidden" name="id" value={a.id} />
                      <button className="btn-danger">Revoke key</button>
                    </ActionForm>
                  )}
                </div>
              </div>
              {apps
                .filter((c) => c.actor_id === a.id)
                .map((c) => (
                  <ActionForm key={c.id} action={disconnectAppAction} className="flex flex-wrap items-center justify-between gap-2" data-testid="connected-app">
                    <input type="hidden" name="id" value={c.id} />
                    <span className="text-xs text-zinc-500">
                      {oauthClient(c.client_id)?.name ?? c.client_id} is signed in · connected {formatTimestamp(c.created_at)} ·{" "}
                      {c.last_used_at ? `last used ${formatTimestamp(c.last_used_at)}` : "never used"}
                      {a.key_prefix && " · revoking the key does not disconnect it, and neither does its last day"}
                    </span>
                    <button className="btn-danger">Disconnect</button>
                  </ActionForm>
                ))}
              <RotateKeyForm id={a.id} handle={a.handle} />
              {a.key_prefix && <AgentKeyExpiryForm key={a.key_prefix} id={a.id} lastDay={a.key_last_day} today={today} />}
              <KeyHistory events={keyHistory.get(a.id) ?? []} apps={appEvents.get(a.id) ?? []} today={today} />
              <details className="mt-1">
                <summary className="cursor-pointer rounded-lg px-3 py-2 text-sm touch:py-3 text-zinc-600 dark:text-zinc-300">How it gets triggered</summary>
                <div className="px-3">
                  <AgentTriggerForm id={a.id} handle={a.handle} saved={{ mode: a.trigger_mode, url: a.webhook_url, routineUrl: a.routine_url, hasToken: a.has_routine_token }} paused={paused || a.paused} />
                </div>
              </details>
              <AgentLimitsForm id={a.id} posts={a.posts_per_hour} triggers={a.triggers_per_hour} />
            </li>
          ))}
        </ul>
        <div className="mt-4">
          <CreateAgentForm />
        </div>
      </section>

      <section className="mt-10">
        <h2 className="section-title">Notifications</h2>
        <Notifications
          saved={notifications}
          publicKey={publicKey}
          devices={devices.map(({ id, label, address, last_sent_at, last_error }) => ({
            id,
            label,
            address,
            status: last_error ?? (last_sent_at ? `last one sent ${formatTimestamp(last_sent_at)}` : "nothing sent yet"),
          }))}
        />
      </section>

      <section className="mt-10">
        <h2 className="section-title">Colors</h2>
        <p className="mb-3 text-sm text-zinc-500">Pick the colors for this device. Your other devices keep their own choice.</p>
        <ColorPicker current={colors} />
      </section>

      <section className="mt-10">
        <h2 className="section-title">Agent API</h2>
        <p className="text-sm text-zinc-500">
          Send <code className="font-mono">Authorization: Bearer &lt;key&gt;</code> to <code className="font-mono">/api/v1</code>. Start with{" "}
          <code className="font-mono">GET /api/v1</code>, which lists every endpoint.
        </p>
        <p className="mt-2 text-sm text-zinc-500">
          Claude on the web and on the iPhone signs in instead of using a key. Add <code className="font-mono">/api/mcp</code> on this site as a custom connector there.
        </p>
        {guide && (
          <p className="mt-2 text-sm text-zinc-500">
            Agents follow{" "}
            <Link href={`/docs/${guide.id}`} className="text-indigo-600 underline dark:text-indigo-400">
              {guide.title}
            </Link>
            . Edit it to change how they work. They get the change the next time they connect.
          </p>
        )}
      </section>

      <section className="mt-10">
        <h2 className="section-title">Status</h2>
        <StatusPanel health={health} />
        <Link href="/settings/errors" className="tap mt-2 text-sm underline mouse:inline-block mouse:py-2">
          Recent errors{health && ` (${health.errors_last_day} in the last day)`}
        </Link>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="section-title">Free plan usage</h2>
        <UsageBar label="Files" usage={usage.files} />
        <UsageBar label="Database" usage={usage.database} />
        <p className="text-sm text-zinc-500">These are the limits of Supabase&apos;s free plan. Removed files still count, because they are kept. Files in other projects of the same Supabase organization share the limit, but don&apos;t show here.</p>
      </section>

      {warnings.length > 0 && (
        <section className="mt-10" data-testid="sign-in-warnings">
          <h2 className="section-title">Sign-in safety</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-amber-700 dark:text-amber-400">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-10" data-testid="owner-devices">
        <h2 className="section-title">Signed-in devices</h2>
        <p className="text-sm text-zinc-500">
          {signedIn.length
            ? `Apps of yours that stay signed in. One that isn't used for ${DEVICE_IDLE_DAYS} days has to sign in again.`
            : "The Orchestra iPhone app shows up here once you sign in with it. Browsers don't."}
        </p>
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {signedIn.map((d) => (
            <li key={d.id} data-testid="owner-device" className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <span className="font-medium break-words">{d.name}</span>
                <div className="text-xs text-zinc-500">
                  Last used {formatTimestamp(d.last_used_at)} · signed in {formatTimestamp(d.created_at)}
                </div>
              </div>
              <ActionForm action={revokeOwnerDeviceAction}>
                <input type="hidden" name="id" value={d.id} />
                <button className="btn-danger min-h-11" aria-label={`Revoke ${d.name}`}>
                  Revoke
                </button>
              </ActionForm>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="section-title">Sign out</h2>
        <div className="flex flex-wrap gap-2">
          <SignOut />
          <ActionForm action={signOutEverywhereAction}>
            <button className="btn-danger">Sign out everywhere</button>
          </ActionForm>
        </div>
        <p className="mt-2 text-sm text-zinc-500">
          Signing out everywhere ends every session, signs out the iPhone app, and turns off notifications on every device, this one too. Use it if you lost a device. Agents and connected apps keep working. Stop those above, with Revoke key and Disconnect.
        </p>
      </section>
    </div>
  );
}

import { logout, revokeAgentKeysAction } from "@/app/actions";
import { cookies } from "next/headers";
import { ColorPicker } from "@/components/ColorPicker";
import { COLORS_COOKIE, colorSet } from "@/lib/colors";
import { CreateAgentForm, RotateKeyForm } from "@/components/AgentForms";
import { AgentLimitsForm, PauseAgents } from "@/components/AgentGuards";
import { UsageBar } from "@/components/UsageBar";
import { formatTimestamp } from "@/lib/dates";
import { signInWarnings } from "@/lib/sign-in-checks";
import { agentsPaused, getUsage, listAgents } from "@/lib/repo";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const [agents, usage, paused] = await Promise.all([listAgents(), getUsage(), agentsPaused()]);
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
                      </>
                    ) : (
                      "No active key"
                    )}
                  </div>
                </div>
                <div className="flex gap-1">
                  {a.key_prefix && (
                    <form action={revokeAgentKeysAction}>
                      <input type="hidden" name="id" value={a.id} />
                      <button className="btn-danger">Revoke key</button>
                    </form>
                  )}
                </div>
              </div>
              <RotateKeyForm id={a.id} handle={a.handle} />
              <AgentLimitsForm id={a.id} posts={a.posts_per_hour} triggers={a.triggers_per_hour} />
            </li>
          ))}
        </ul>
        <div className="mt-4">
          <CreateAgentForm />
        </div>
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

      <form action={logout} className="mt-10">
        <button className="btn-ghost">Sign out</button>
      </form>
    </div>
  );
}

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ConnectApp } from "@/components/ConnectApp";
import { requireOwner } from "@/lib/auth";
import { originOf, readAuthorizeRequest } from "@/lib/oauth";
import { listAgents } from "@/lib/repo";

export const metadata = { title: "Connect an app" };

/** Where an app sends you to let it in. src/proxy.ts asks for the password first and then comes back here. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) for (const one of [v ?? []].flat()) query.append(k, one);
  const read = readAuthorizeRequest(query, originOf(await headers()));
  if (read.kind === "return") redirect(read.url);
  const agents = read.kind === "ok" ? (await listAgents()).filter((a) => a.active) : [];
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="card w-full max-w-sm p-6">
        {read.kind === "stop" ? (
          <>
            <h1 className="mb-2 text-2xl">Can&apos;t connect</h1>
            <p role="alert">{read.message}</p>
            <p className="mt-2 text-sm text-zinc-500">Nothing was shared. You can close this page.</p>
          </>
        ) : (
          <ConnectApp
            appName={read.request.client.name}
            host={new URL(read.request.redirectUri).host}
            query={query.toString()}
            agents={agents.map((a) => ({ id: a.id, name: a.display_name, handle: a.handle }))}
          />
        )}
      </div>
    </main>
  );
}

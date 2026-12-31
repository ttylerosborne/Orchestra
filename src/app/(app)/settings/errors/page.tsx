import Link from "next/link";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { formatTimestamp } from "@/lib/dates";
import { listErrors, ValidationError } from "@/lib/repo";

export const metadata = { title: "Recent errors" };

export default async function ErrorsPage({ searchParams }: { searchParams: Promise<{ cursor?: string | string[] }> }) {
  await requireOwner();
  const { cursor } = await searchParams;
  const { rows, next_cursor } = await listErrors({ limit: 50, cursor: typeof cursor === "string" ? cursor : undefined }).catch((e) => {
    if (e instanceof ValidationError) redirect("/settings/errors"); // a link that was cut off starts at the newest again
    throw e;
  });
  return (
    <div>
      <Link href="/settings" className="tap text-sm text-zinc-500 underline mouse:inline-block mouse:py-2">
        Settings
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Recent errors</h1>
      <p className="mt-1 text-sm text-zinc-500">
        What went wrong in the last 30 days, on your screens and in what agents called. What was typed or sent is never kept.
      </p>
      {rows.length === 0 && <p className="mt-6 text-sm text-zinc-500">{cursor ? "No older errors." : "No errors. Nice."}</p>}
      <ul className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800">
        {rows.map((e) => (
          <li key={e.id} className="py-3" data-testid="error-row">
            <div className="flex flex-wrap justify-between gap-x-3 text-sm">
              <span className="font-medium">{e.actor ? e.actor.display_name : "Nobody signed in"}</span>
              <span className="text-zinc-500">{formatTimestamp(e.at)}</span>
            </div>
            <div className="break-words font-mono text-xs text-zinc-500">
              {e.route} · {e.status} {e.code}
            </div>
            <p className="break-words text-sm">{e.message}</p>
          </li>
        ))}
      </ul>
      {next_cursor && (
        <Link href={`/settings/errors?cursor=${encodeURIComponent(next_cursor)}`} className="btn-ghost mt-4 inline-block">
          Older
        </Link>
      )}
    </div>
  );
}

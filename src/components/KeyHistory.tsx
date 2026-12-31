import { formatDue, formatTimestamp, todayInOwnerTz } from "@/lib/dates";
import { oauthClient } from "@/lib/oauth";
import type { AppEvent, KeyEvent } from "@/lib/repo";

function describe(e: KeyEvent, today: string): string {
  const { key, expires_at } = e.changes;
  switch (e.action) {
    case "created":
      return `made key ${key.to}…`;
    case "rotated":
      return `replaced key ${key.from}… with ${key.to}…`;
    case "revoked":
      return `ended key ${key.from}…`;
    default:
      // The time saved is the first moment the key no longer works, so step back into its last day.
      return expires_at?.to ? `set the key to work through ${formatDue(lastDayOf(expires_at.to as string), today)}` : "took the end date off the key";
  }
}

function describeApp(e: AppEvent): string {
  const app = oauthClient(e.client_id)?.name ?? e.client_id;
  switch (e.what) {
    case "connected":
      return `${e.owner} connected ${app}`;
    case "owner":
      return `${e.owner} disconnected ${app}`;
    case "newer":
      return `${app} was connected again, which ended the older connection`;
    case "copied":
      return `${app} was disconnected, because an old sign-in was used a second time and may have been copied`;
  }
}

const lastDayOf = (endsAt: string) => todayInOwnerTz(new Date(Date.parse(endsAt) - 60_000));

export function KeyHistory({ events, apps, today }: { events: KeyEvent[]; apps: AppEvent[]; today: string }) {
  // Each kind comes with its own newest ten, so an app that connects often can't push the keys out.
  const lines = [
    ...events.map((e) => ({ id: String(e.id), at: e.created_at, text: `${e.actor.display_name} ${describe(e, today)}` })),
    ...apps.map((e) => ({ id: e.id, at: e.at, text: describeApp(e) })),
  ]
    // The driver gives Date objects, and Date.parse would drop their milliseconds.
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  if (!lines.length) return null;
  return (
    <details className="mt-1" data-testid="key-history">
      <summary className="cursor-pointer rounded-lg px-3 py-2 text-sm touch:py-3 text-zinc-600 dark:text-zinc-300">Key and app history</summary>
      <ul className="space-y-1 px-3 text-xs text-zinc-500">
        {lines.map((l) => (
          <li key={l.id}>
            {l.text} · {formatTimestamp(l.at)}
          </li>
        ))}
      </ul>
    </details>
  );
}

import { formatDue, formatTimestamp, todayInOwnerTz } from "@/lib/dates";
import type { KeyEvent } from "@/lib/repo";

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

const lastDayOf = (endsAt: string) => todayInOwnerTz(new Date(Date.parse(endsAt) - 60_000));

export function KeyHistory({ events, today }: { events: KeyEvent[]; today: string }) {
  if (!events.length) return null;
  return (
    <details className="mt-1" data-testid="key-history">
      <summary className="cursor-pointer rounded-lg px-3 py-2 text-sm touch:py-3 text-zinc-600 dark:text-zinc-300">Key history</summary>
      <ul className="space-y-1 px-3 text-xs text-zinc-500">
        {events.map((e) => (
          <li key={e.id}>
            {e.actor.display_name} {describe(e, today)} · {formatTimestamp(e.created_at)}
          </li>
        ))}
      </ul>
    </details>
  );
}

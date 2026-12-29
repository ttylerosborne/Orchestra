import { formatTimestamp } from "@/lib/dates";
import type { Health } from "@/lib/health";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The same facts as GET /api/v1/health, in words. */
export function StatusPanel({ health: h }: { health: Health | null }) {
  if (!h) return <p className="text-sm font-medium" data-testid="status-panel">The status could not be read.</p>;
  const { pending, stuck, failed } = h.deliveries;
  const rows: [label: string, bad: boolean, text: string][] = [
    ["Database", false, "Answering"],
    ["Database version", h.missing_migrations.length > 0, h.missing_migrations.length ? `Behind, missing ${h.missing_migrations.join(", ")}` : "Up to date"],
    ["Last backup", h.backup.state === "late", h.backup.state === "none" ? "Not set up yet" : `${h.backup.last_at ? formatTimestamp(h.backup.last_at) : "Unknown"}${h.backup.state === "late" ? " (late)" : ""}`],
    ["Webhooks", stuck > 0, `${pending} waiting${stuck ? `, ${stuck} stuck` : ""}, ${plural(failed, "failure")} in the last 7 days`],
  ];
  return (
    <div data-testid="status-panel" data-ok={h.ok}>
      <p className="mb-2 text-sm font-medium">{h.ok ? "Everything is working." : "Something needs a look."}</p>
      <dl className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
        {rows.map(([label, bad, text]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-3 py-2">
            <dt>{label}</dt>
            <dd className={bad ? "font-medium text-amber-700 dark:text-amber-400" : "text-zinc-500"}>{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

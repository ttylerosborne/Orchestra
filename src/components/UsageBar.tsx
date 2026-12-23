import { formatUsage, type Usage } from "@/lib/usage";

const BAR = { ok: "bg-indigo-600", warning: "bg-amber-500", full: "bg-red-600" };
const NOTE = { ok: "", warning: "Getting full", full: "Full" };

export function UsageBar({ label, usage }: { label: string; usage: Usage }) {
  const { used_bytes, limit_bytes, percent, level } = usage;
  return (
    <div data-testid="usage" data-level={level}>
      <div className="flex flex-wrap justify-between gap-x-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-zinc-500">
          {NOTE[level] && <strong className="text-zinc-900 dark:text-zinc-100">{NOTE[level]}. </strong>}
          {formatUsage(used_bytes)} of about {formatUsage(limit_bytes)} ({percent}%)
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.min(percent, 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
      >
        <div className={`h-full ${BAR[level]}`} style={{ width: `${Math.min(percent, 100)}%` }} />
      </div>
    </div>
  );
}

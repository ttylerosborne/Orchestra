import Link from "next/link";
import type { Guide } from "@/lib/repo";

/** The guide for agents, pinned above the other docs. */
export function GuideRow({ guide }: { guide: Guide }) {
  return (
    <div className="relative mt-4 rounded-lg border border-zinc-200 px-3 py-2.5 dark:border-zinc-800" data-testid="guide-row">
      <Link href={`/docs/${guide.id}`} className="stretched block truncate font-medium">
        {guide.title}
      </Link>
      <div className="mt-0.5 text-xs text-zinc-500">Pinned. Every agent gets these rules when it connects.</div>
    </div>
  );
}

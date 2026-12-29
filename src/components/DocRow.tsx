import Link from "next/link";
import { ActorName } from "@/components/ActorName";
import { formatTimestamp } from "@/lib/dates";
import type { DocSummary } from "@/lib/repo";

export function DocRow({ doc, showList = false }: { doc: DocSummary; showList?: boolean }) {
  return (
    <li className="relative border-b border-zinc-100 py-2.5 last:border-0 dark:border-zinc-800" data-testid="doc-row">
      <Link href={`/docs/${doc.id}`} className="stretched block truncate">
        {doc.title}
      </Link>
      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
        <span>
          <ActorName actor={doc.updated_by_actor} /> · {formatTimestamp(doc.updated_at)}
        </span>
        {showList && doc.list_name && <span className="text-zinc-400">{doc.list_name}</span>}
      </div>
    </li>
  );
}

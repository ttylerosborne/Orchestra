"use client";

import Link from "next/link";
import { reorderListAction } from "@/app/actions";
import { ListDot } from "@/components/ListColor";
import { Sortable } from "@/components/Sortable";
import type { List } from "@/lib/repo";

export function SortableLists({ lists }: { lists: List[] }) {
  return (
    <Sortable
      id="sort-lists"
      items={lists.map((l) => ({ ...l, title: l.name }))}
      onReorder={reorderListAction}
      renderRow={(l, { rowRef, style, handle }) => (
        <li ref={rowRef} style={style} data-testid="list-row" className="flex items-center gap-3 border-b border-zinc-100 last:border-0 dark:border-zinc-800">
          <Link href={`/lists/${l.id}`} className="flex min-w-0 flex-1 items-center gap-2.5 py-3">
            <ListDot color={l.color} />
            <span className="truncate">{l.name}</span>
          </Link>
          <span className="shrink-0 text-sm text-zinc-400">{l.open_count} open</span>
          {handle}
        </li>
      )}
    />
  );
}

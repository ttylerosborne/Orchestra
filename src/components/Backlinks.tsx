import Link from "next/link";
import { refHref } from "@/lib/refs";
import type { Backlink } from "@/lib/repo";

export function Backlinks({ items }: { items: Backlink[] }) {
  if (!items.length) return null;
  return (
    <section className="mt-8" data-testid="backlinks">
      <h2 className="section-title">Mentioned in</h2>
      <ul className="mouse:space-y-1.5">
        {items.map((b) => (
          <li key={b.id} className="flex items-baseline gap-2">
            <span className="w-10 shrink-0 text-xs text-zinc-500">{b.type === "task" ? `#${b.number}` : "Doc"}</span>
            <Link href={refHref(b)} className="min-w-0 flex-1 truncate hover:underline touch:py-2.5">
              {b.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

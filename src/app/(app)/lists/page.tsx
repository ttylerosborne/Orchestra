import Link from "next/link";
import { createListAction } from "@/app/actions";
import { listLists } from "@/lib/repo";

export const metadata = { title: "Lists" };

export default async function ListsPage() {
  const lists = await listLists();
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Lists</h1>
      <ul className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800">
        {lists.map((l) => (
          <li key={l.id}>
            <Link href={`/lists/${l.id}`} className="flex items-center justify-between py-3">
              <span>{l.name}</span>
              <span className="text-sm text-zinc-400">{l.open_count} open</span>
            </Link>
          </li>
        ))}
        {!lists.length && <li className="py-3 text-sm text-zinc-500">No lists yet. Make your first one below.</li>}
      </ul>
      <form action={createListAction} className="mt-6 flex gap-2">
        <input name="name" required maxLength={120} placeholder="New list name" aria-label="New list name" className="input flex-1" />
        <button className="btn-primary">Create list</button>
      </form>
    </div>
  );
}

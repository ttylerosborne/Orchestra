import Link from "next/link";
import { createListAction, restoreListAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { ListDot } from "@/components/ListColor";
import { SortableLists } from "@/components/SortableLists";
import { requireOwner } from "@/lib/auth";
import { listLists } from "@/lib/repo";

export const metadata = { title: "Lists" };

export default async function ListsPage() {
  await requireOwner();
  const [lists, archived] = await Promise.all([listLists(), listLists({ archived: true })]);
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Lists</h1>
      <div className="mt-4">
        {lists.length > 0 ? (
          <SortableLists lists={lists} />
        ) : (
          <p className="py-3 text-sm text-zinc-500">No lists yet. Make your first one below.</p>
        )}
      </div>
      <ActionForm action={createListAction} className="mt-6 flex gap-2">
        <input name="name" required maxLength={120} placeholder="New list name" aria-label="New list name" className="input min-w-0 flex-1" />
        <button className="btn-primary">Create list</button>
      </ActionForm>
      {archived.length > 0 && (
        <details className="mt-10" data-testid="archived-lists">
          <summary className="section-title cursor-pointer">Archived {archived.length}</summary>
          <ul>
            {archived.map((l) => (
              <li key={l.id} className="flex items-center gap-2.5 py-1.5 text-zinc-500">
                <ListDot color={l.color} />
                <span className="min-w-0 flex-1 truncate">{l.name}</span>
                <ActionForm action={restoreListAction}>
                  <input type="hidden" name="id" value={l.id} />
                  <button className="btn-ghost" aria-label={`Restore "${l.name}"`}>
                    Restore
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
        </details>
      )}
      {/* The sidebar has this link too, but phones don't show the sidebar. */}
      <Link href="/trash" className="tap mt-10 text-sm text-zinc-500 underline md:hidden">
        Trash
      </Link>
    </div>
  );
}

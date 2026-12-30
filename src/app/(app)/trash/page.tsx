import { RestoreForm } from "@/components/RestoreForm";
import { requireOwner } from "@/lib/auth";
import { formatTimestamp } from "@/lib/dates";
import { listDeletedTasks } from "@/lib/repo";

export const metadata = { title: "Trash" };

export default async function TrashPage() {
  await requireOwner();
  const { rows: tasks } = await listDeletedTasks({ limit: 500 });
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Trash</h1>
      <p className="text-sm text-zinc-500">Deleted tasks stay here until you restore them. Nothing is removed for good.</p>
      {!tasks.length && <p className="mt-10 text-center text-sm text-zinc-500">The trash is empty.</p>}
      <ul className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800">
        {tasks.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-3 py-2.5" data-testid="trash-row">
            <div className="min-w-0 flex-1">
              <div className="truncate">{t.title}</div>
              <div className="mt-0.5 text-xs text-zinc-500">
                Deleted by{" "}
                <span className={t.deleted_by.kind === "agent" ? "text-violet-600 dark:text-violet-400" : ""}>{t.deleted_by.display_name}</span>
                {" · "}
                {formatTimestamp(t.deleted_at)}
                {" · "}
                {t.list_name}
                {t.list_archived && " (archived list)"}
                {t.deleted_subtask_count > 0 && ` · with ${t.deleted_subtask_count} ${t.deleted_subtask_count === 1 ? "subtask" : "subtasks"}`}
              </div>
            </div>
            <RestoreForm id={t.id} title={t.title} />
          </li>
        ))}
      </ul>
    </div>
  );
}

import { notFound } from "next/navigation";
import { archiveListAction, renameListAction, restoreListAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { AutoSubmitText } from "@/components/AutoSubmit";
import { DocRow } from "@/components/DocRow";
import { ListColorPicker } from "@/components/ListColor";
import { SortableTasks } from "@/components/SortableTasks";
import { QuickAdd } from "@/components/QuickAdd";
import Link from "next/link";
import { TaskFilters } from "@/components/TaskFilters";
import { TaskRow } from "@/components/TaskRow";
import { requireOwner } from "@/lib/auth";
import { todayInOwnerTz } from "@/lib/dates";
import { countTasks, getList, listDocs, listTasks, NotFoundError } from "@/lib/repo";
import { STATUS_LABEL, type Status } from "@/lib/schemas";
import { parseTaskFilters, quickAddDefaults, taskFiltersHref } from "@/lib/task-filters";

// A list that has been in use for a while has far more done tasks than anyone looks at, and they made the page slow.
const DONE_SHOWN = 30;
const DONE_MAX = 500;

export default async function ListPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwner();
  const { id } = await params;
  const list = await getList(id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  if (list.archived) {
    return (
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{list.name}</h1>
        <p className="mt-4 text-sm text-zinc-500">This list is archived. Its tasks are hidden, not deleted, and come back when you restore it.</p>
        <ActionForm action={restoreListAction} className="mt-4">
          <input type="hidden" name="id" value={list.id} />
          <button className="btn-primary">Restore this list</button>
        </ActionForm>
      </div>
    );
  }
  const today = todayInOwnerTz();
  const search = await searchParams;
  const filters = parseTaskFilters(search);
  const allDone = search.done === "all";
  const filtered = Boolean(filters.priority || filters.due);
  const query = {
    listId: list.id,
    parentId: null,
    priorities: filters.priority ? [filters.priority] : undefined,
    due: filters.due,
    sort: "manual" as const,
    limit: 500,
  };
  const groups: Status[] = ["doing", "todo", "waiting"];
  // Done is fetched on its own so a long history can't push open tasks past the limit.
  const [open, done, doneCount, docs] = await Promise.all([
    listTasks({ ...query, statuses: groups }),
    listTasks({ ...query, statuses: ["done"], sort: "finished", limit: allDone ? DONE_MAX : DONE_SHOWN }),
    countTasks({ ...query, statuses: ["done"] }),
    listDocs({ listId: list.id }),
  ]);
  const add = quickAddDefaults(filters, today);
  return (
    <div>
      <ActionForm action={renameListAction}>
        <input type="hidden" name="id" value={list.id} />
        <AutoSubmitText
          key={list.name}
          name="name"
          aria-label="List name"
          defaultValue={list.name}
          maxLength={120}
          className="w-full rounded-md bg-transparent text-2xl font-semibold tracking-tight outline-none focus:bg-zinc-50 dark:focus:bg-zinc-900"
        />
      </ActionForm>
      <div className="mt-4">
        <QuickAdd listId={list.id} priority={add.priority} dueDate={add.dueDate} placeholder={add.placeholder} />
        {add.hint && <p className="mt-1.5 text-xs text-zinc-500">{add.hint}</p>}
      </div>
      <TaskFilters path={`/lists/${list.id}`} filters={filters} />
      {groups.map((s) => {
        const group = open.filter((t) => t.status === s);
        if (!group.length) return null;
        return (
          <section key={s} className="mt-6" data-testid={`group-${s}`}>
            <h2 className="section-title">
              {STATUS_LABEL[s]} <span className="font-normal text-zinc-400">{group.length}</span>
            </h2>
            <SortableTasks id={`sort-${s}`} tasks={group} today={today} />
          </section>
        );
      })}
      {!open.length && !done.length && (
        <p className="mt-10 text-center text-sm text-zinc-500">{filtered ? "No tasks match these filters." : "No tasks yet."}</p>
      )}
      {done.length > 0 && (
        <details className="mt-6" data-testid="group-done" open={allDone}>
          <summary className="section-title cursor-pointer">Done {doneCount}</summary>
          <ul>
            {done.map((t) => (
              <TaskRow key={t.id} task={t} today={today} />
            ))}
          </ul>
          {doneCount > done.length &&
            (allDone ? (
              <p className="mt-3 text-sm text-zinc-500">
                These are the last {done.length} finished. To find an older one, <Link href="/search?all=1" className="underline">search with done tasks included</Link>.
              </p>
            ) : (
              <Link
                href={`${taskFiltersHref(`/lists/${list.id}`, filters)}${filtered ? "&" : "?"}done=all`}
                scroll={false}
                prefetch={false}
                className="mt-1 inline-block py-3 text-sm underline"
              >
                Show {doneCount > DONE_MAX ? `the last ${DONE_MAX}` : `all ${doneCount}`}
              </Link>
            ))}
        </details>
      )}
      {docs.length > 0 && (
        <section className="mt-8" data-testid="list-docs">
          <h2 className="section-title">Docs</h2>
          <ul>
            {docs.map((d) => (
              <DocRow key={d.id} doc={d} />
            ))}
          </ul>
        </section>
      )}
      <details className="mt-12 text-sm text-zinc-500">
        <summary className="cursor-pointer">List options</summary>
        <h2 className="section-title mt-4">Color</h2>
        <ListColorPicker listId={list.id} color={list.color} />
        <ActionForm action={archiveListAction} className="mt-4">
          <input type="hidden" name="id" value={list.id} />
          <button className="btn-danger">Archive this list</button>
        </ActionForm>
      </details>
    </div>
  );
}

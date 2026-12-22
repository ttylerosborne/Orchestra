import { notFound } from "next/navigation";
import { archiveListAction, renameListAction } from "@/app/actions";
import { AutoSubmitText } from "@/components/AutoSubmit";
import { DocRow } from "@/components/DocRow";
import { QuickAdd } from "@/components/QuickAdd";
import { TaskRow } from "@/components/TaskRow";
import { todayInOwnerTz } from "@/lib/dates";
import { getList, listDocs, listTasks, NotFoundError } from "@/lib/repo";
import { STATUS_LABEL, type Status } from "@/lib/schemas";

export default async function ListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const list = await getList(id).catch((e) => {
    if (e instanceof NotFoundError || /invalid input syntax/.test(String(e))) notFound();
    throw e;
  });
  const today = todayInOwnerTz();
  const [tasks, docs] = await Promise.all([listTasks({ listId: list.id, parentId: null }), listDocs({ listId: list.id })]);
  const groups: Status[] = ["doing", "todo", "waiting"];
  const done = tasks.filter((t) => t.status === "done");
  return (
    <div>
      <form action={renameListAction}>
        <input type="hidden" name="id" value={list.id} />
        <AutoSubmitText
          name="name"
          aria-label="List name"
          defaultValue={list.name}
          maxLength={120}
          className="w-full rounded-md bg-transparent text-2xl font-semibold tracking-tight outline-none focus:bg-zinc-50 dark:focus:bg-zinc-900"
        />
      </form>
      <div className="mt-4">
        <QuickAdd listId={list.id} />
      </div>
      {groups.map((s) => {
        const group = tasks.filter((t) => t.status === s);
        if (!group.length) return null;
        return (
          <section key={s} className="mt-6" data-testid={`group-${s}`}>
            <h2 className="section-title">
              {STATUS_LABEL[s]} <span className="font-normal text-zinc-400">{group.length}</span>
            </h2>
            <ul>
              {group.map((t) => (
                <TaskRow key={t.id} task={t} today={today} />
              ))}
            </ul>
          </section>
        );
      })}
      {!tasks.length && <p className="mt-10 text-center text-sm text-zinc-500">No tasks yet.</p>}
      {done.length > 0 && (
        <details className="mt-6" data-testid="group-done">
          <summary className="section-title cursor-pointer">Done {done.length}</summary>
          <ul>
            {done.map((t) => (
              <TaskRow key={t.id} task={t} today={today} />
            ))}
          </ul>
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
        <form action={archiveListAction} className="mt-2">
          <input type="hidden" name="id" value={list.id} />
          <button className="btn-danger">Archive this list</button>
        </form>
      </details>
    </div>
  );
}

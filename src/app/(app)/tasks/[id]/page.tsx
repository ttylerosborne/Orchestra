import { HashFocus } from "@/components/HashFocus";
import Link from "next/link";
import { notFound } from "next/navigation";
import { addCommentAction, deleteTaskAction, updateTaskAction } from "@/app/actions";
import { AutoSubmitDate, AutoSubmitSelect, AutoSubmitText } from "@/components/AutoSubmit";
import { Files } from "@/components/Files";
import { Markdown } from "@/components/Markdown";
import { NotesEditor } from "@/components/NotesEditor";
import { QuickAdd } from "@/components/QuickAdd";
import { TaskRow } from "@/components/TaskRow";
import { formatTimestamp, todayInOwnerTz } from "@/lib/dates";
import { attachmentIds, getTask, listActivity, listComments, listFiles, listLists, listTasks, NotFoundError, type Activity } from "@/lib/repo";
import { PRIORITIES, STATUSES, STATUS_LABEL } from "@/lib/schemas";

function describe(a: Activity): string {
  if (a.entity_type === "attachment") return a.action === "created" ? "attached a file" : a.action === "deleted" ? "removed a file" : "updated a file";
  if (a.action === "created") return a.entity_type === "comment" ? "commented" : `created this ${a.entity_type === "task" ? "task" : a.entity_type}`;
  if (a.action === "deleted") return "deleted this";
  const parts = Object.entries(a.changes).map(([k, v]) => {
    const to = v.to === null || v.to === "" ? "none" : String(v.to);
    switch (k) {
      case "status":
        return `set status to ${STATUS_LABEL[to as keyof typeof STATUS_LABEL] ?? to}`;
      case "priority":
        return `set priority to ${to}`;
      case "due_date":
        return to === "none" ? "cleared the due date" : `set due date to ${to}`;
      case "notes_md":
        return "edited notes";
      case "title":
        return `renamed to "${to}"`;
      case "list_id":
        return "moved to another list";
      case "completed_at":
        return "";
      default:
        return `changed ${k}`;
    }
  });
  return parts.filter(Boolean).join(", ") || "updated";
}

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const task = await getTask(id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const today = todayInOwnerTz();
  const [subtasks, comments, lists, parent, files, fileIds] = await Promise.all([
    task.parent_id ? Promise.resolve([]) : listTasks({ parentId: task.id }),
    listComments(task.id),
    listLists(),
    task.parent_id ? getTask(task.parent_id) : Promise.resolve(null),
    listFiles({ type: "task", id: task.id }),
    attachmentIds({ type: "task", id: task.id }),
  ]);
  const activity = await listActivity([task.id, ...comments.map((c) => c.id), ...fileIds]);

  return (
    <article>
      <nav className="text-sm text-zinc-500">
        <Link href={`/lists/${task.list_id}`} className="hover:underline">
          {task.list_name}
        </Link>
        {parent && (
          <>
            {" / "}
            <Link href={`/tasks/${parent.id}`} className="hover:underline">
              {parent.title}
            </Link>
          </>
        )}
        <span className="text-zinc-300 dark:text-zinc-600"> · #{task.number}</span>
      </nav>

      <form action={updateTaskAction} className="mt-1">
        <input type="hidden" name="id" value={task.id} />
        <AutoSubmitText
          key={task.title}
          name="title"
          aria-label="Task title"
          defaultValue={task.title}
          maxLength={500}
          className="w-full rounded-md bg-transparent text-2xl font-semibold tracking-tight outline-none focus:bg-zinc-50 dark:focus:bg-zinc-900"
        />
      </form>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <form action={updateTaskAction}>
          <input type="hidden" name="id" value={task.id} />
          <label className="section-title block" htmlFor="status">Status</label>
          <AutoSubmitSelect id="status" name="status" defaultValue={task.status} key={task.status} className="input w-full py-1.5">
            {STATUSES.map((s) => (
              <option key={s} value={s}>{STATUS_LABEL[s]}</option>
            ))}
          </AutoSubmitSelect>
        </form>
        <form action={updateTaskAction}>
          <input type="hidden" name="id" value={task.id} />
          <label className="section-title block" htmlFor="priority">Priority</label>
          <AutoSubmitSelect id="priority" name="priority" defaultValue={task.priority ?? ""} key={task.priority ?? ""} className="input w-full py-1.5 capitalize">
            <option value="">None</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>
            ))}
          </AutoSubmitSelect>
        </form>
        <form action={updateTaskAction}>
          <input type="hidden" name="id" value={task.id} />
          <label className="section-title block" htmlFor="due_date">Due</label>
          <AutoSubmitDate id="due_date" name="due_date" defaultValue={task.due_date ?? ""} key={task.due_date ?? ""} className="input w-full py-1.5" />
        </form>
        {!task.parent_id && (
          <form action={updateTaskAction}>
            <input type="hidden" name="id" value={task.id} />
            <label className="section-title block" htmlFor="list_id">List</label>
            <AutoSubmitSelect id="list_id" name="list_id" defaultValue={task.list_id} key={task.list_id} className="input w-full py-1.5">
              {lists.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </AutoSubmitSelect>
          </form>
        )}
      </div>

      <section className="mt-6">
        <h2 className="section-title">Notes</h2>
        <NotesEditor key={task.updated_at} taskId={task.id} initial={task.notes_md} />
      </section>

      <Files owner={{ type: "task", id: task.id }} files={files} />

      {!task.parent_id && (
        <section className="mt-8" data-testid="subtasks">
          <h2 className="section-title">
            Subtasks {subtasks.length > 0 && <span className="font-normal text-zinc-400">{subtasks.filter((s) => s.status === "done").length}/{subtasks.length}</span>}
          </h2>
          <ul>
            {subtasks.map((s) => (
              <TaskRow key={s.id} task={s} today={today} />
            ))}
          </ul>
          <div className="mt-2">
            <QuickAdd parentId={task.id} placeholder="Add a subtask" label="New subtask title" />
          </div>
        </section>
      )}

      <section className="mt-8" data-testid="comments">
        <h2 className="section-title">Comments</h2>
        <HashFocus prefix="comment-" />
        <ul className="space-y-3">
          {comments.map((c) => (
            <li
              key={c.id}
              id={`comment-${c.id}`}
              className="card data-[focused]:border-amber-400 data-[focused]:bg-amber-50 dark:data-[focused]:border-amber-500 dark:data-[focused]:bg-amber-950/40"
              data-testid="comment"
            >
              <div className="mb-1 flex items-center gap-2 text-xs text-zinc-500">
                <span className={`font-medium ${c.author.kind === "agent" ? "text-violet-600 dark:text-violet-400" : "text-zinc-800 dark:text-zinc-200"}`}>
                  {c.author.display_name}
                </span>
                {c.author.kind === "agent" && <span className="chip bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">agent</span>}
                <span>{formatTimestamp(c.created_at)}</span>
              </div>
              <Markdown>{c.body_md}</Markdown>
            </li>
          ))}
        </ul>
        <form action={addCommentAction} className="mt-3 space-y-2">
          <input type="hidden" name="task_id" value={task.id} />
          <textarea name="body_md" required rows={3} aria-label="New comment" placeholder="Write a comment (markdown)" className="input w-full" />
          <button className="btn-primary">Comment</button>
        </form>
      </section>

      <section className="mt-8" data-testid="history">
        <h2 className="section-title">History</h2>
        <ol className="space-y-1.5 text-sm text-zinc-600 dark:text-zinc-400">
          {activity.map((a) => (
            <li key={a.id} data-testid="history-item">
              <span className={`font-medium ${a.actor.kind === "agent" ? "text-violet-600 dark:text-violet-400" : "text-zinc-800 dark:text-zinc-200"}`}>
                {a.actor.display_name}
              </span>{" "}
              {describe(a)}
              {a.via !== "web" && <span className="text-zinc-400"> via {a.via.toUpperCase()}</span>}
              <span className="text-zinc-400"> · {formatTimestamp(a.created_at)}</span>
            </li>
          ))}
        </ol>
      </section>

      <form action={deleteTaskAction} className="mt-12">
        <input type="hidden" name="id" value={task.id} />
        <button className="btn-danger">Delete task</button>
      </form>
    </article>
  );
}

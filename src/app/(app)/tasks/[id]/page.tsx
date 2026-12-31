import { DoneShortcut } from "@/components/CommandPalette";
import { HashFocus } from "@/components/HashFocus";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteTaskAction, releaseTaskAction, updateTaskAction } from "@/app/actions";
import { ActorName } from "@/components/ActorName";
import { AutoSubmitSelect, AutoSubmitText } from "@/components/AutoSubmit";
import { Backlinks } from "@/components/Backlinks";
import { CommentForm } from "@/components/CommentForm";
import { DueChip } from "@/components/DueChip";
import { Files } from "@/components/Files";
import { Requests } from "@/components/Requests";
import { Markdown } from "@/components/Markdown";
import { NotesEditor } from "@/components/NotesEditor";
import { ParentForm } from "@/components/ParentForm";
import { QuickAdd } from "@/components/QuickAdd";
import { SortableTasks } from "@/components/SortableTasks";
import { CHIP_EMPTY, PRIORITY_STYLE, STATUS_STYLE } from "@/components/TaskRow";
import { requireOwner } from "@/lib/auth";
import { formatTimestamp, todayInOwnerTz } from "@/lib/dates";
import { attachmentIds, getTask, listActivity, listBacklinks, listComments, listFiles, listLists, listRequestsAbout, listTasks, NotFoundError, resolveRefs, type Activity } from "@/lib/repo";
import { describeRequest } from "@/lib/request-text";
import { PRIORITIES, STATUSES, STATUS_LABEL } from "@/lib/schemas";

function describe(a: Activity): string {
  if (a.entity_type === "request") return describeRequest(a);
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
      case "deleted_at":
        return "restored this";
      case "parent_id":
        return to === "none" ? "made this a normal task" : "made this a subtask";
      case "claimed_by":
        return to === "none" ? "released this" : "claimed this";
      case "claimed_at":
      case "completed_at":
        return "";
      default:
        return `changed ${k}`;
    }
  });
  return parts.filter(Boolean).join(", ") || "updated";
}

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const { id } = await params;
  const task = await getTask(id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const today = todayInOwnerTz();
  const [subtasks, comments, lists, parent, siblings, files, fileIds, requests] = await Promise.all([
    task.parent_id ? Promise.resolve([]) : listTasks({ parentId: task.id, sort: "manual", limit: 500 }),
    listComments(task.id),
    listLists(),
    task.parent_id ? getTask(task.parent_id) : Promise.resolve(null),
    task.parent_id
      ? Promise.resolve([])
      : listTasks({ listId: task.list_id, parentId: null, statuses: ["todo", "doing", "waiting"], sort: "manual", limit: 500 }),
    listFiles({ type: "task", id: task.id }),
    attachmentIds({ type: "task", id: task.id }),
    listRequestsAbout("task", task.id),
  ]);
  const candidates = siblings.filter((t) => t.id !== task.id).map((t) => ({ id: t.id, title: t.title }));
  const [activity, backlinks, refs] = await Promise.all([
    listActivity([task.id, ...comments.map((c) => c.id), ...fileIds, ...requests.map((r) => r.id)]),
    listBacklinks("task", task.id),
    resolveRefs([task.notes_md, ...comments.map((c) => c.body_md), ...requests.map((r) => r.question)]),
  ]);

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
        <span className="text-zinc-400"> · #{task.number}</span>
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

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <form action={updateTaskAction}>
          <input type="hidden" name="id" value={task.id} />
          <AutoSubmitSelect name="status" aria-label="Status" defaultValue={task.status} key={task.status} className={`chip-field ${STATUS_STYLE[task.status]}`}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{STATUS_LABEL[s]}</option>
            ))}
          </AutoSubmitSelect>
        </form>
        <form action={updateTaskAction}>
          <input type="hidden" name="id" value={task.id} />
          <AutoSubmitSelect
            name="priority"
            aria-label="Priority"
            defaultValue={task.priority ?? ""}
            key={task.priority ?? ""}
            className={`chip-field ${task.priority ? PRIORITY_STYLE[task.priority] : CHIP_EMPTY}`}
          >
            <option value="">No priority</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>
            ))}
          </AutoSubmitSelect>
        </form>
        <form action={updateTaskAction}>
          <input type="hidden" name="id" value={task.id} />
          <DueChip key={task.due_date ?? ""} due={task.due_date} today={today} done={task.status === "done"} />
        </form>
        {task.due_date && (
          // Its own form: clearing the date input from a script doesn't save in iPhone Safari.
          <form action={updateTaskAction} className="-ml-2">
            <input type="hidden" name="id" value={task.id} />
            <input type="hidden" name="due_date" value="" />
            <button
              aria-label="Remove date"
              className="flex size-10 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
            >
              <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </form>
        )}
        {!task.parent_id && (
          <form action={updateTaskAction}>
            <input type="hidden" name="id" value={task.id} />
            <AutoSubmitSelect name="list_id" aria-label="List" defaultValue={task.list_id} key={task.list_id} className={`chip-field max-w-48 ${CHIP_EMPTY}`}>
              {!lists.some((l) => l.id === task.list_id) && <option value={task.list_id}>{task.list_name} (archived)</option>}
              {lists.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </AutoSubmitSelect>
          </form>
        )}
      </div>

      {task.claimed_by && (
        <form action={releaseTaskAction} className="mt-3 flex flex-wrap items-center gap-x-2 text-sm text-zinc-500" data-testid="claim">
          <input type="hidden" name="id" value={task.id} />
          <input type="hidden" name="holder" value={task.claimed_by.id} />
          <span>
            Claimed by <ActorName actor={task.claimed_by} /> · {formatTimestamp(task.claimed_at!)}
          </span>
          {task.status !== "done" && <button className="btn-ghost">Release</button>}
        </form>
      )}

      <Requests requests={requests} refs={refs} />

      <section className="mt-6">
        <h2 className="section-title">Notes</h2>
        {/* Keyed on the notes, not on updated_at: a status change must not throw away notes being typed. */}
        <NotesEditor key={task.notes_md} taskId={task.id} initial={task.notes_md} refs={refs} />
      </section>

      <Files owner={{ type: "task", id: task.id }} files={files} />

      <Backlinks items={backlinks} />

      {!task.parent_id && (
        <section className="mt-8" data-testid="subtasks">
          <h2 className="section-title">
            Subtasks {subtasks.length > 0 && <span className="font-normal text-zinc-400">{subtasks.filter((s) => s.status === "done").length} of {subtasks.length}</span>}
          </h2>
          <SortableTasks id="sort-subtasks" tasks={subtasks} today={today} />
          <div className="mt-2">
            <QuickAdd parentId={task.id} placeholder="Add a subtask" label="New subtask title" />
          </div>
        </section>
      )}

      <section className="mt-8" data-testid="comments">
        <h2 className="section-title">Comments</h2>
        <HashFocus prefix="comment-" />
        <DoneShortcut id={task.id} done={task.status === "done"} />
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
              <Markdown refs={refs}>{c.body_md}</Markdown>
            </li>
          ))}
        </ul>
        <CommentForm taskId={task.id} />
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

      <details className="mt-12 text-sm" data-testid="task-options">
        <summary className="cursor-pointer text-zinc-500">Task options</summary>
        <div className="mt-3">
          <ParentForm key={task.parent_id ?? ""} taskId={task.id} isSubtask={task.parent_id !== null} candidates={candidates} />
        </div>
      </details>

      <form action={deleteTaskAction} className="mt-4">
        <input type="hidden" name="id" value={task.id} />
        <button className="btn-danger">Delete task</button>
      </form>
    </article>
  );
}

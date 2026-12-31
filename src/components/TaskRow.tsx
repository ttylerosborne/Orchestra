import type { CSSProperties, ReactNode, Ref } from "react";
import Link from "next/link";
import { toggleDoneAction } from "@/app/actions";
import { ActorName } from "@/components/ActorName";
import { formatDue } from "@/lib/dates";
import type { Task } from "@/lib/repo";
import type { Status } from "@/lib/schemas";

export const PRIORITY_STYLE: Record<string, string> = {
  urgent: "bg-tomato text-ink",
  high: "bg-sun text-ink",
  normal: "bg-sky-soft text-ink",
  low: "bg-white text-zinc-600",
};

export const STATUS_STYLE: Record<Status, string> = {
  todo: "bg-white text-ink",
  doing: "bg-mint text-ink",
  waiting: "bg-bubblegum text-ink",
  done: "bg-zinc-100 text-zinc-600",
};

/** A chip with nothing set, or nothing to shout about. */
export const CHIP_EMPTY = "border-2 border-ink bg-white text-ink";

export function TaskRow({
  task,
  today,
  showList = false,
  handle,
  rowRef,
  style,
}: {
  task: Task;
  today: string;
  showList?: boolean;
  /** The drag handle and what it needs, in lists that can be reordered. */
  handle?: ReactNode;
  rowRef?: Ref<HTMLLIElement>;
  style?: CSSProperties;
}) {
  const done = task.status === "done";
  const overdue = !done && task.due_date !== null && task.due_date < today;
  return (
    <li ref={rowRef} style={style} className="flex items-center gap-3 border-b border-zinc-100 py-2.5 last:border-0 dark:border-zinc-800" data-testid="task-row">
      <form action={toggleDoneAction}>
        <input type="hidden" name="id" value={task.id} />
        <input type="hidden" name="done" value={done ? "0" : "1"} />
        <button
          type="submit"
          aria-label={done ? `Mark "${task.title}" not done` : `Mark "${task.title}" done`}
          className={`flex size-6 shrink-0 items-center justify-center rounded-lg border-2 border-ink ${done ? "bg-ink text-white" : "bg-white hover:bg-mint"}`}
        >
          {done && (
            <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M3 8.5l3 3 7-7" />
            </svg>
          )}
        </button>
      </form>
      <div className="min-w-0 flex-1">
        <Link href={`/tasks/${task.id}`} className={`block truncate font-bold ${done ? "text-zinc-400 line-through" : ""}`}>
          {task.title}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
          {task.status === "doing" && <span className={`chip ${STATUS_STYLE.doing}`}>Doing</span>}
          {task.status === "waiting" && <span className={`chip ${STATUS_STYLE.waiting}`}>Waiting</span>}
          {task.claimed_by && !done && <span data-testid="claimed-by"><ActorName actor={task.claimed_by} /></span>}
          {task.priority && task.priority !== "normal" && <span className={`chip ${PRIORITY_STYLE[task.priority]}`}>{task.priority}</span>}
          {task.due_date && <span className={overdue ? "font-medium text-red-600" : ""}>{formatDue(task.due_date, today)}</span>}
          {task.subtask_count > 0 && (
            <span>
              {task.subtask_done} of {task.subtask_count} subtasks
            </span>
          )}
          {showList && <span className="text-zinc-400">{task.list_name}</span>}
          <span className="text-zinc-400">#{task.number}</span>
        </div>
      </div>
      {handle}
    </li>
  );
}

import { SortableTaskRows } from "@/components/SortableTaskRows";
import type { TaskRowData } from "@/components/TaskRow";
import type { Task } from "@/lib/repo";

function withoutNotes(task: Task): TaskRowData {
  const { notes_md, ...row } = task;
  void notes_md;
  return row;
}

/** Tasks that can be dragged into order. Everything given to a browser component is sent along with the page, so the notes come off here. */
export function SortableTasks({ id, tasks, today }: { id: string; tasks: Task[]; today: string }) {
  return <SortableTaskRows id={id} tasks={tasks.map(withoutNotes)} today={today} />;
}

"use client";

import { reorderTaskAction } from "@/app/actions";
import { Sortable } from "@/components/Sortable";
import { TaskRow, type TaskRowData } from "@/components/TaskRow";

/** Use SortableTasks, which keeps what a row doesn't show out of the page. */
export function SortableTaskRows({ id, tasks, today }: { id: string; tasks: TaskRowData[]; today: string }) {
  return (
    <Sortable id={id} items={tasks} onReorder={reorderTaskAction} renderRow={(task, row) => <TaskRow task={task} today={today} {...row} />} />
  );
}

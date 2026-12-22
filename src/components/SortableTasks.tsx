"use client";

import { reorderTaskAction } from "@/app/actions";
import { Sortable } from "@/components/Sortable";
import { TaskRow } from "@/components/TaskRow";
import type { Task } from "@/lib/repo";

export function SortableTasks({ id, tasks, today }: { id: string; tasks: Task[]; today: string }) {
  return (
    <Sortable id={id} items={tasks} onReorder={reorderTaskAction} renderRow={(task, row) => <TaskRow task={task} today={today} {...row} />} />
  );
}

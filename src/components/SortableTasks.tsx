"use client";

import { startTransition, useOptimistic } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { reorderTaskAction } from "@/app/actions";
import { TaskRow } from "@/components/TaskRow";
import type { Task } from "@/lib/repo";

function SortableRow({ task, today }: { task: Task; today: string }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  return (
    <TaskRow
      task={task}
      today={today}
      rowRef={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        ...(isDragging ? { position: "relative", zIndex: 1, opacity: 0.7 } : {}),
      }}
      handle={
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Reorder "${task.title}"`}
          // touch-none lets a finger drag the handle without scrolling the page.
          className="-mr-2 flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-zinc-300 hover:text-zinc-500 active:cursor-grabbing dark:text-zinc-600"
        >
          <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden="true">
            <path d="M2 4.5h12V6H2zM2 10h12v1.5H2z" />
          </svg>
        </button>
      }
    />
  );
}

/** Task rows that can be dragged by their handle, with a mouse, a finger or the keyboard (space, arrows, space). */
export function SortableTasks({ id, tasks, today }: { id: string; tasks: Task[]; today: string }) {
  // Shows the new order at once, then settles on what the server saved.
  const [shown, setShown] = useOptimistic(tasks);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const title = (taskId: string | number) => shown.find((t) => t.id === taskId)?.title ?? "task";
  const place = (taskId: string | number) => `position ${shown.findIndex((t) => t.id === taskId) + 1} of ${shown.length}`;

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = shown.findIndex((t) => t.id === active.id);
    const to = shown.findIndex((t) => t.id === over.id);
    const next = arrayMove(shown, from, to);
    startTransition(async () => {
      setShown(next);
      await reorderTaskAction(String(active.id), next[to - 1]?.id ?? null);
    });
  }

  return (
    <DndContext
      id={id}
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: { draggable: "Press space to pick up, the arrow keys to move, space to drop, escape to cancel." },
        announcements: {
          onDragStart: ({ active }) => `Picked up ${title(active.id)}.`,
          onDragOver: ({ active, over }) => (over ? `${title(active.id)} is over ${place(over.id)}.` : undefined),
          onDragEnd: ({ active, over }) => (over ? `Dropped ${title(active.id)} at ${place(over.id)}.` : `Dropped ${title(active.id)}.`),
          onDragCancel: ({ active }) => `Cancelled. ${title(active.id)} went back.`,
        },
      }}
    >
      <SortableContext items={shown.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul>
          {shown.map((t) => (
            <SortableRow key={t.id} task={t} today={today} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

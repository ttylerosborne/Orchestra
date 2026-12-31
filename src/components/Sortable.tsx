"use client";

import { startTransition, useOptimistic, type CSSProperties, type ReactNode, type Ref } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useNotice } from "@/components/Notice";
import { whySaveFailed } from "@/lib/connection";

type Item = { id: string; title: string };

/** What a row needs to be draggable: put rowRef and style on its <li>, and render the handle inside it. */
export type RowProps = { rowRef: Ref<HTMLLIElement>; style: CSSProperties; handle: ReactNode };

function SortableRow<T extends Item>({ item, renderRow }: { item: T; renderRow: (item: T, row: RowProps) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return renderRow(item, {
    rowRef: setNodeRef,
    style: {
      transform: CSS.Translate.toString(transform),
      transition,
      ...(isDragging ? { position: "relative", zIndex: 1, opacity: 0.7 } : {}),
    },
    handle: (
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        data-own-touch
        aria-label={`Reorder "${item.title}"`}
        // touch-none lets a finger drag the handle without scrolling the page.
        className="flex size-11 mouse:-mr-2 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-zinc-300 hover:text-zinc-500 active:cursor-grabbing dark:text-zinc-600"
      >
        <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden="true">
          <path d="M2 4.5h12V6H2zM2 10h12v1.5H2z" />
        </svg>
      </button>
    ),
  });
}

/** Rows that can be dragged by their handle, with a mouse, a finger or the keyboard (space, arrows, space). */
export function Sortable<T extends Item>({
  id,
  items,
  onReorder,
  renderRow,
}: {
  id: string;
  items: T[];
  /** Saves the move: put the item right after another one, or first when afterId is null. */
  onReorder: (itemId: string, afterId: string | null) => Promise<void>;
  renderRow: (item: T, row: RowProps) => ReactNode;
}) {
  // Shows the new order at once, then settles on what the server saved.
  const showNotice = useNotice();
  const [shown, setShown] = useOptimistic(items);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const title = (itemId: string | number) => shown.find((t) => t.id === itemId)?.title ?? "item";
  const place = (itemId: string | number) => `position ${shown.findIndex((t) => t.id === itemId) + 1} of ${shown.length}`;

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = shown.findIndex((t) => t.id === active.id);
    const to = shown.findIndex((t) => t.id === over.id);
    const next = arrayMove(shown, from, to);
    startTransition(async () => {
      setShown(next);
      try {
        await onReorder(String(active.id), next[to - 1]?.id ?? null);
      } catch (e) {
        showNotice(whySaveFailed(e)); // and the row goes back to where it was
      }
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
            <SortableRow key={t.id} item={t} renderRow={renderRow} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

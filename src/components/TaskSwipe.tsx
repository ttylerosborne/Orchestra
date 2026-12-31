"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toggleDoneAction, updateTaskAction } from "@/app/actions";
import { useSave } from "@/components/ActionForm";
import { ownerToday, shiftDate } from "@/lib/dates";
import type { TaskRowData } from "@/components/TaskRow";
import { STATUSES, STATUS_LABEL } from "@/lib/choices";
import { direction, EDGE, SWIPE_AT, swipeResult } from "@/lib/swipe";

/**
 * What a finger can do on a task row: swipe right for done, left for more. Both are shortcuts.
 * The checkbox and the task's own page do the same with a tap.
 */
export function TaskSwipe({ task, children }: { task: TaskRowData; children: React.ReactNode }) {
  const { save } = useSave();
  const [dx, setDx] = useState(0);
  const moved = useRef(0); // the same, but never behind the finger
  const start = useRef<{ x: number; y: number; swiping: boolean } | null>(null);
  const swiped = useRef(false);
  const sheet = useRef<HTMLDialogElement>(null);
  // The date when the sheet opened. The one the page came with can be from yesterday, when the app was left open.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn !== null;
  const done = task.status === "done";

  useEffect(() => {
    if (open) sheet.current?.showModal();
  }, [open]);

  const send = (action: (fd: FormData) => Promise<void>, fields: Record<string, string>) => {
    const fd = new FormData();
    fd.set("id", task.id);
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    save(() => action(fd));
  };
  const change = (fields: Record<string, string>) => {
    sheet.current?.close();
    send(updateTaskAction, fields);
  };
  const end = (finished: boolean) => {
    const result = finished && start.current?.swiping ? swipeResult(moved.current) : null;
    start.current = null;
    moved.current = 0;
    setDx(0);
    // The browser may send a click right after. A later one is meant.
    setTimeout(() => (swiped.current = false), 300);
    if (result === "done") send(toggleDoneAction, { done: done ? "0" : "1" });
    if (result === "more") setOpenedOn(ownerToday());
  };

  const today = openedOn ?? "";
  const dates = !open ? [] : [
    ["Today", today],
    ["Tomorrow", shiftDate(today, 1)],
    ["Next week", shiftDate(today, 7)],
    ["No date", ""],
  ];
  const choice = (on: boolean) => `min-h-11 rounded-2xl border-2 border-ink px-4 text-sm font-bold ${on ? "bg-sun" : "bg-white"}`;

  return (
    <>
      {dx !== 0 && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 flex items-center rounded-lg px-4 text-sm font-bold text-ink ${dx > 0 ? "justify-start bg-mint" : "justify-end bg-sun"} ${Math.abs(dx) < SWIPE_AT ? "opacity-60" : ""}`}
        >
          {dx < 0 ? "More" : done ? "Not done" : "Done"}
        </div>
      )}
      <div
        // Only opaque while it covers something, so it doesn't paint over the round corners of the card.
        className={`relative flex min-w-0 flex-1 touch-pan-y items-center gap-0.5 py-1 touch:pr-2.5 mouse:gap-3 mouse:py-2.5 ${dx ? "bg-white" : ""}`}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        onTouchStart={(e) => {
          swiped.current = false;
          const { clientX: x, clientY: y } = e.touches[0];
          start.current = e.touches.length > 1 || x < EDGE ? null : { x, y, swiping: false };
        }}
        onTouchMove={(e) => {
          const from = start.current;
          if (!from) return;
          moved.current = e.touches[0].clientX - from.x;
          if (!from.swiping) {
            const way = direction(moved.current, e.touches[0].clientY - from.y);
            if (!way) return;
            if (way !== "sideways") return void (start.current = null);
            from.swiping = swiped.current = true;
          }
          setDx(moved.current);
        }}
        onTouchEnd={() => end(true)}
        onTouchCancel={() => end(false)}
        onClickCapture={(e) => {
          // Letting go of a swipe is not a tap on what is under the finger.
          if (!swiped.current) return;
          swiped.current = false;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {children}
      </div>
      {open && (
        <dialog
          ref={sheet}
          aria-label={`More for "${task.title}"`}
          onClose={() => setOpenedOn(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) e.currentTarget.close(); // the dimmed page behind it
          }}
          className="mx-auto mb-0 mt-auto w-full max-w-lg rounded-t-3xl border-2 border-b-0 border-ink bg-white p-0 text-ink backdrop:bg-zinc-950/40"
        >
          <div className="space-y-4 p-4 pb-[calc(1rem+var(--safe-bottom))]">
            <h2 className="line-clamp-2 font-display text-lg font-extrabold">{task.title}</h2>
            <div role="group" aria-label="Status" className="flex flex-wrap gap-2">
              {STATUSES.map((s) => (
                <button key={s} type="button" aria-pressed={task.status === s} className={choice(task.status === s)} onClick={() => change({ status: s })}>
                  {STATUS_LABEL[s]}
                </button>
              ))}
            </div>
            <div role="group" aria-label="Due" className="flex flex-wrap gap-2">
              {dates.map(([label, date]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={(task.due_date ?? "") === date}
                  className={choice((task.due_date ?? "") === date)}
                  onClick={() => change({ due_date: date })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex justify-between gap-2">
              <Link href={`/tasks/${task.id}`} className="btn-ghost flex min-h-11 items-center">
                Open task
              </Link>
              <button type="button" className="btn-ghost min-h-11" onClick={() => sheet.current?.close()}>
                Cancel
              </button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}

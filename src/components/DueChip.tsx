"use client";

import { CHIP_EMPTY } from "@/components/TaskRow";
import { formatDue } from "@/lib/dates";

/** Shows the due date in words. A real date input sits on top of it, invisible, so a tap opens the device's own picker. */
export function DueChip({ due, today, done }: { due: string | null; today: string; done: boolean }) {
  const overdue = due !== null && due < today && !done;
  return (
    <span
      className={`relative inline-flex h-10 items-center rounded-full px-3.5 text-base font-medium focus-within:ring-2 focus-within:ring-indigo-500 ${
        overdue ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" : CHIP_EMPTY
      }`}
    >
      {due ? `Due ${formatDue(due, today)}` : "No due date"}
      <input
        type="date"
        name="due_date"
        aria-label="Due"
        defaultValue={due ?? ""}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        onClick={(e) => {
          // On the Mac, a click on the text part of a date input doesn't open the picker by itself.
          try {
            e.currentTarget.showPicker();
          } catch {
            // Not supported or not allowed here. The input still works.
          }
        }}
        className="absolute -inset-px h-10 w-[calc(100%+2px)] cursor-pointer opacity-0"
      />
    </span>
  );
}

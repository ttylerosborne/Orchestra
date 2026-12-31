"use client";

import { useRef } from "react";
import { createTaskAction } from "@/app/actions";
import { useSave } from "@/components/ActionForm";
import { useNotice } from "@/components/Notice";

export function QuickAdd({
  listId,
  parentId,
  priority,
  dueDate,
  placeholder = "Add a task",
  label = "New task title",
}: {
  listId?: string;
  parentId?: string;
  priority?: string;
  dueDate?: string;
  placeholder?: string;
  label?: string;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const { save } = useSave();
  const showNotice = useNotice();
  return (
    <form
      ref={ref}
      // onSubmit (not action) so React doesn't reset the form after the save,
      // which would wipe a title typed while the previous one was saving.
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        form.reset();
        const box = form.elements.namedItem("title") as HTMLInputElement;
        box.focus();
        save(
          () => createTaskAction(fd),
          (why) => {
            // Put it back to try again, unless the next one is already being typed.
            if (!box.value) box.value = String(fd.get("title"));
            showNotice(`"${fd.get("title")}": ${why}`);
          },
        );
      }}
      className="flex gap-2"
    >
      {listId && <input type="hidden" name="list_id" value={listId} />}
      {parentId && <input type="hidden" name="parent_id" value={parentId} />}
      {priority && <input type="hidden" name="priority" value={priority} />}
      {dueDate && <input type="hidden" name="due_date" value={dueDate} />}
      <input
        name="title"
        required
        maxLength={500}
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        enterKeyHint="done"
        className="input min-w-0 flex-1"
      />
      <button type="submit" className="btn-primary">
        Add
      </button>
    </form>
  );
}

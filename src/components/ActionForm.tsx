"use client";

import { createContext, useContext, useTransition, type ComponentProps } from "react";
import { useNotice } from "@/components/Notice";
import { whySaveFailed } from "@/lib/connection";

/** Runs a server action. One that can't reach Orchestra says so in a notice instead of taking the page down. */
export function useSave() {
  const showNotice = useNotice();
  const [pending, startTransition] = useTransition();
  const save = (run: () => Promise<unknown>, onFail?: (why: string) => void) =>
    startTransition(async () => {
      try {
        await run();
      } catch (e) {
        const why = whySaveFailed(e);
        if (onFail) onFail(why);
        else showNotice(why);
      }
    });
  return { save, pending };
}

const SavingContext = createContext(false);
/** Whether the ActionForm around this is saving. */
export const useSaving = () => useContext(SavingContext);

/** A picker that saves by itself goes back to what is saved. Typed text stays, so it can be sent again. */
function putPickersBack(form: HTMLFormElement) {
  for (const el of form.elements) {
    if (el instanceof HTMLSelectElement) for (const o of el.options) o.selected = o.defaultSelected;
    if (el instanceof HTMLInputElement && el.type === "date") el.value = el.defaultValue;
  }
}

/** A form for a server action. Before the page's code has loaded it works as a plain form. */
export function ActionForm({
  action,
  onSaved,
  children,
  ...props
}: Omit<ComponentProps<"form">, "action" | "onSubmit"> & { action: (fd: FormData) => Promise<unknown>; onSaved?: () => void }) {
  const { save, pending } = useSave();
  const showNotice = useNotice();
  return (
    <form
      {...props}
      action={action as (fd: FormData) => Promise<void>}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form, (e.nativeEvent as SubmitEvent).submitter);
        save(
          async () => {
            await action(fd);
            onSaved?.();
          },
          (why) => {
            putPickersBack(form);
            showNotice(why);
          },
        );
      }}
    >
      <SavingContext value={pending}>{children}</SavingContext>
    </form>
  );
}

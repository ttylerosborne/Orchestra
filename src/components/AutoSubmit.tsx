"use client";

import type { ComponentProps } from "react";

/** A <select> that saves as soon as it changes. */
export function AutoSubmitSelect(props: ComponentProps<"select">) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

/** A date input that saves as soon as it changes. */
export function AutoSubmitDate(props: ComponentProps<"input">) {
  return <input type="date" {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

/** A text input that saves on blur or Enter, only when the value changed. */
export function AutoSubmitText({ defaultValue, ...props }: ComponentProps<"input"> & { defaultValue: string }) {
  return (
    <input
      {...props}
      defaultValue={defaultValue}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        const v = e.currentTarget.value.trim();
        if (!v) e.currentTarget.value = defaultValue;
        else if (v !== defaultValue) e.currentTarget.form?.requestSubmit();
      }}
    />
  );
}

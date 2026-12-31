"use client";

import type { ComponentProps } from "react";

/** A <select> that saves as soon as it changes. */
export function AutoSubmitSelect(props: ComponentProps<"select">) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

/** The title of a page, edited in place. It saves on blur or Enter, only when it changed, and VoiceOver finds it as the page's heading. */
export function AutoSubmitText({ defaultValue, className = "", ...props }: ComponentProps<"input"> & { defaultValue: string }) {
  return (
    <h1>
      <input
        {...props}
        className={`font-sans ${className}`}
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
    </h1>
  );
}

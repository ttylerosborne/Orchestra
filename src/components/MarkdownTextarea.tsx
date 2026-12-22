"use client";

import type { ComponentProps } from "react";

type Props = Omit<ComponentProps<"textarea">, "value" | "onChange"> & { value: string; onValueChange: (value: string) => void };

/** The one box for writing markdown, shared by task notes and docs. 16px on phones, so Safari does not zoom in. */
export function MarkdownTextarea({ value, onValueChange, className = "", ...rest }: Props) {
  return <textarea {...rest} value={value} onChange={(e) => onValueChange(e.target.value)} className={`input w-full font-mono md:text-sm ${className}`} />;
}

"use client";

import type { ComponentProps } from "react";
import { SuggestTextarea } from "@/components/SuggestTextarea";
import { linkSources } from "@/lib/link-suggestions";

type Props = Omit<ComponentProps<typeof SuggestTextarea>, "sources" | "placement">;

/** The one box for writing markdown, shared by task notes and docs. 16px on phones, so Safari does not zoom in. */
export function MarkdownTextarea({ className = "", ...rest }: Props) {
  return <SuggestTextarea {...rest} sources={linkSources} placement="cursor" className={`input block w-full font-mono md:text-sm ${className}`} />;
}

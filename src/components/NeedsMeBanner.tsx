"use client";

import Link from "next/link";
import { useUnread } from "@/components/UnreadReplies";

/** At the top of Today, while agents wait for an answer. */
export function NeedsMeBanner() {
  const { open_requests: open } = useUnread().summary;
  if (!open) return null;
  return (
    <Link
      href="/needs-me"
      data-testid="needs-me-banner"
      className="mt-4 flex items-center justify-between rounded-2xl border-2 border-ink bg-sun px-4 py-3 text-sm font-bold shadow-hard-sm"
    >
      {open === 1 ? "1 question needs you" : `${open} questions need you`}
      <span aria-hidden="true">→</span>
    </Link>
  );
}

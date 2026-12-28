"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { markRepliesReadAction } from "@/app/actions";
import { getJson } from "@/lib/get-json";
import type { UnreadSummary } from "@/lib/repo";

const POLL_MS = 30_000;

type Unread = {
  summary: UnreadSummary;
  /** Asks the server again. */
  check: () => Promise<void>;
  markRead: (messageIds: string[]) => Promise<void>;
};
const UnreadContext = createContext<Unread | null>(null);

/** The agent replies Tyler hasn't read, and the questions he hasn't answered. */
export function useUnread(): Unread {
  return useContext(UnreadContext)!;
}

/** Keeps the count up to date on every screen, and shows it on the app icon where the browser can. */
export function UnreadProvider({ initial, children }: { initial: UnreadSummary; children: React.ReactNode }) {
  const [summary, setSummary] = useState(initial);

  const check = useCallback(async () => {
    const latest = await getJson<UnreadSummary>("/feed/unread", { reload: false }).catch(() => null);
    if (latest) setSummary(latest);
  }, []);

  const markRead = useCallback(async (messageIds: string[]) => setSummary(await markRepliesReadAction(messageIds)), []);

  useEffect(() => {
    const checkIfVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    const timer = setInterval(checkIfVisible, POLL_MS);
    document.addEventListener("visibilitychange", checkIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", checkIfVisible);
    };
  }, [check]);

  useEffect(() => {
    // Desktop browsers show this on an installed app. An iPhone also wants permission for notifications first, and refuses until then.
    void navigator.setAppBadge?.(summary.count).catch(() => {});
  }, [summary.count]);

  return <UnreadContext value={{ summary, check, markRead }}>{children}</UnreadContext>;
}

/** For a page that lists these things itself: loads it again when what it shows is out of date, also after going back to it. */
export function KeepFresh({ shown }: { shown: Partial<UnreadSummary> }) {
  const { summary, check } = useUnread();
  const router = useRouter();
  const shownKey = JSON.stringify(shown); // the page makes a new object each time
  useEffect(() => void check(), [check]);
  useEffect(() => {
    // Every check sets a new summary, so a refresh that failed is tried again.
    const now: Partial<UnreadSummary> = summary;
    const before: Partial<UnreadSummary> = JSON.parse(shownKey);
    if (Object.entries(before).some(([key, value]) => now[key as keyof UnreadSummary] !== value)) router.refresh();
  }, [summary, shownKey, router]);
  return null;
}

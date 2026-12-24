"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { markFeedReadAction } from "@/app/actions";
import { getJson } from "@/lib/get-json";

const POLL_MS = 30_000;

const Unread = createContext<{ count: number; markRead: (messageId: string) => Promise<void> }>({ count: 0, markRead: async () => {} });

/** How many agent replies Tyler hasn't read, and a way to mark them read. */
export const useUnread = () => useContext(Unread);

/** Keeps the count up to date on every screen, and shows it on the app icon where the browser can. */
export function UnreadProvider({ initial, children }: { initial: number; children: React.ReactNode }) {
  const [count, setCount] = useState(initial);
  const known = useRef(initial);
  const router = useRouter();
  const path = usePathname();

  const update = useCallback((next: number) => {
    const changed = next !== known.current;
    known.current = next;
    setCount(next);
    return changed;
  }, []);

  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const result = await getJson<{ count: number }>("/feed/unread", { reload: false }).catch(() => null);
      // Today lists the replies themselves, so it has to load again.
      if (result && update(result.count) && path === "/") router.refresh();
    };
    const timer = setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [path, router, update]);

  useEffect(() => {
    // Desktop browsers show this on an installed app. An iPhone also wants permission for notifications first, and refuses until then.
    void navigator.setAppBadge?.(count).catch(() => {});
  }, [count]);

  const markRead = useCallback(
    async (messageId: string) => {
      const result = await markFeedReadAction(messageId);
      update(result.unread);
    },
    [update],
  );

  return <Unread value={{ count, markRead }}>{children}</Unread>;
}

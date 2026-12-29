"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useNotice } from "@/components/Notice";
import { useUnread } from "@/components/UnreadReplies";
import { getJson } from "@/lib/get-json";
import { direction, PULL_AT, pullDistance } from "@/lib/swipe";

/** Opened from the Home Screen. In Safari itself the browser has its own pull to refresh. */
const isHomeScreenApp = () => ("standalone" in navigator && navigator.standalone === true) || window.matchMedia("(display-mode: standalone)").matches;

/** Places where a finger going down means something else. The feed reloads by itself. */
const BUSY = "textarea, input, select, dialog, [data-palette], [data-own-touch]";

export function PullToRefresh() {
  const router = useRouter();
  const showNotice = useNotice();
  const { check } = useUnread();
  const [pulled, setPulled] = useState(0);
  const [refreshing, startTransition] = useTransition();
  const start = useRef<{ x: number; y: number; pulling: boolean } | null>(null);
  const distance = useRef(0);

  useEffect(() => {
    if (!isHomeScreenApp()) return;
    const move = (to: number) => {
      distance.current = to;
      setPulled(to);
    };
    const refresh = () =>
      startTransition(async () => {
        // It can replace what is being typed, or turn into a full reload when Orchestra was updated.
        if (document.querySelector("[data-unsaved]")) return showNotice("Save what you're writing first, then refresh.");
        try {
          // Ask for something small first: a refresh that fails opens the browser's own error page.
          await getJson("/feed/unread");
        } catch {
          return showNotice("Couldn't refresh. Check your connection and try again.");
        }
        startTransition(() => router.refresh());
        void check();
      });
    const onStart = (e: TouchEvent) => {
      const busy = e.touches.length > 1 || window.scrollY > 0 || (e.target as Element).closest?.(BUSY);
      start.current = busy ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY, pulling: false };
    };
    const onMove = (e: TouchEvent) => {
      const from = start.current;
      if (!from) return;
      const dy = e.touches[0].clientY - from.y;
      if (!from.pulling) {
        const way = direction(e.touches[0].clientX - from.x, dy);
        if (!way) return;
        if (way !== "down") return void (start.current = null);
        from.pulling = true;
      }
      move(pullDistance(dy));
    };
    const onEnd = (e: TouchEvent) => {
      if (start.current?.pulling && e.type === "touchend" && distance.current >= PULL_AT) refresh();
      start.current = null;
      move(0);
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [router, showNotice, check]);

  if (!pulled && !refreshing) return null;
  return (
    <div
      role="status"
      data-testid="pull-to-refresh"
      style={{ transform: `translate(-50%, ${refreshing ? 0 : pulled - PULL_AT}px)`, opacity: refreshing ? 1 : pulled / PULL_AT }}
      className="pointer-events-none fixed left-1/2 top-[calc(0.75rem+var(--safe-top))] z-20 rounded-full border-2 border-ink bg-sun px-4 py-1.5 text-sm font-bold text-ink"
    >
      {refreshing ? "Refreshing…" : pulled >= PULL_AT ? "Let go to refresh" : "Pull to refresh"}
    </div>
  );
}

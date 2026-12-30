"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { canPush, keepOn, PUSH_CHANGED, turnOffHere } from "@/lib/push-browser";

const CHECK_EVERY_MS = 10 * 60_000;

/** Turns notifications on again when they stopped on this device by themselves, and asks for a tap if it can't. */
export function KeepNotifications() {
  const router = useRouter();
  const [stopped, setStopped] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, start] = useTransition();

  useEffect(() => {
    let last = 0;
    const check = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < CHECK_EVERY_MS) return;
      last = Date.now();
      // Offline, or signed out: it looks again next time.
      keepOn().then((state) => setStopped(state === "ask"), () => (last = 0));
    };
    const settled = () => {
      setStopped(false);
      router.refresh(); // Settings lists the devices
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener(PUSH_CHANGED, settled);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener(PUSH_CHANGED, settled);
    };
  }, [router]);

  if (!stopped) return null;
  const turnOn = () =>
    start(async () => {
      setFailed(false);
      try {
        // First, because browsers only ask right after a tap.
        if (canPush()) await Notification.requestPermission();
        // Also off when he turned it off elsewhere since, which only Settings can undo.
        if ((await keepOn()) === "on") setStopped(false);
        else setFailed(true);
      } catch {
        setFailed(true);
      }
    });
  const leaveOff = () => start(() => turnOffHere().catch(() => setFailed(true)));
  return (
    <div role="status" data-testid="notifications-stopped" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-ink bg-sun px-4 py-3 text-sm font-bold shadow-hard-sm">
      <span className="min-w-0 flex-1 basis-48">{failed ? "That didn't work. Try again, or look in Settings." : "Notifications stopped on this device."}</span>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary min-h-11" disabled={busy} onClick={turnOn}>
          Turn on again
        </button>
        <button type="button" className="btn-ghost min-h-11" disabled={busy} onClick={leaveOff}>
          Leave off
        </button>
      </div>
    </div>
  );
}

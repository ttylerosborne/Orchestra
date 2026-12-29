"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { RELOAD_NEEDED } from "@/lib/connection";
import { useKeyboard } from "@/lib/use-keyboard";
import { useOnline } from "@/lib/use-online";

const NoticeContext = createContext<(text: string) => void>(() => {});

/** Shows a message that stays until it is dismissed, also when whatever it is about has left the page. */
export function useNotice() {
  return useContext(NoticeContext);
}

export function NoticeProvider({ children }: { children: React.ReactNode }) {
  const [notices, setNotices] = useState<string[]>([]);
  // Trying the same thing again while offline doesn't need a second copy.
  const show = useCallback((text: string) => setNotices((all) => (all.at(-1) === text ? all : [...all, text])), []);
  const online = useOnline();
  const keyboard = useKeyboard();
  const onFeed = usePathname() === "/feed";
  // The feed says it itself, above its message box. With the keyboard open there is no room to spare.
  const banner = !online && !onFeed && !keyboard;

  // Offline, opening another page would end on the browser's own error page, which a home-screen app can't leave.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (navigator.onLine || e.defaultPrevented) return;
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.getAttribute("href")!.startsWith("#")) return;
      e.preventDefault();
      e.stopPropagation();
      document.querySelector<HTMLDialogElement>("dialog[open]")?.close(); // it would cover the notice
      show("You're offline. That opens again when you're back online.");
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }, [show]);

  return (
    <NoticeContext value={show}>
      {children}
      {(notices.length > 0 || banner) && (
        <div
          style={keyboard ? { bottom: keyboard.below + 8 } : undefined}
          className="fixed inset-x-4 bottom-[calc(5.5rem+var(--safe-bottom))] z-20 mx-auto max-h-[50dvh] max-w-lg space-y-2 overflow-y-auto md:bottom-6"
        >
          {notices.map((text, i) => (
            <div
              key={i}
              role="alert"
              className="flex items-start gap-3 rounded-2xl border-2 border-ink bg-sun p-3 text-sm font-medium text-ink"
            >
              <p className="min-w-0 flex-1 break-words py-2">{text}</p>
              {text.endsWith(RELOAD_NEEDED) && (
                <button type="button" onClick={() => window.location.reload()} className="min-h-11 shrink-0 px-2 font-bold underline">
                  Reload
                </button>
              )}
              <button type="button" onClick={() => setNotices((all) => all.filter((_, n) => n !== i))} className="min-h-11 shrink-0 px-2 font-medium">
                Dismiss
              </button>
            </div>
          ))}
          {banner && (
            <p role="status" data-testid="offline" className="rounded-2xl border-2 border-ink bg-bubblegum px-3 py-2 text-center text-sm font-bold text-ink">
              You&apos;re offline. Changes won&apos;t save.
            </p>
          )}
        </div>
      )}
    </NoticeContext>
  );
}

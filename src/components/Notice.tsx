"use client";

import { createContext, useCallback, useContext, useState } from "react";

const NoticeContext = createContext<(text: string) => void>(() => {});

/** Shows a message that stays until it is dismissed, also when whatever it is about has left the page. */
export function useNotice() {
  return useContext(NoticeContext);
}

export function NoticeProvider({ children }: { children: React.ReactNode }) {
  const [notices, setNotices] = useState<string[]>([]);
  const show = useCallback((text: string) => setNotices((all) => [...all, text]), []);
  return (
    <NoticeContext value={show}>
      {children}
      {notices.length > 0 && (
        <div className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 mx-auto max-h-[50dvh] max-w-lg space-y-2 overflow-y-auto md:bottom-6">
          {notices.map((text, i) => (
            <div
              key={i}
              role="alert"
              className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 shadow-lg dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
            >
              <p className="min-w-0 flex-1 break-words py-2">{text}</p>
              <button type="button" onClick={() => setNotices((all) => all.filter((_, n) => n !== i))} className="min-h-11 shrink-0 px-2 font-medium">
                Dismiss
              </button>
            </div>
          ))}
        </div>
      )}
    </NoticeContext>
  );
}

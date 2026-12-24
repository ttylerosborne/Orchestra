"use client";

import { createContext, useContext, useState } from "react";

const NoticeContext = createContext<(text: string) => void>(() => {});

/** Shows a message that stays until it is dismissed, also when whatever it is about has left the page. */
export function useNotice() {
  return useContext(NoticeContext);
}

export function NoticeProvider({ children }: { children: React.ReactNode }) {
  const [text, setText] = useState<string>();
  return (
    <NoticeContext value={setText}>
      {children}
      {text && (
        <div
          role="alert"
          className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-lg items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 shadow-lg md:bottom-6 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          <p className="max-h-40 min-w-0 flex-1 overflow-y-auto break-words py-2">{text}</p>
          <button type="button" onClick={() => setText(undefined)} className="min-h-11 shrink-0 px-2 font-medium">
            Dismiss
          </button>
        </div>
      )}
    </NoticeContext>
  );
}

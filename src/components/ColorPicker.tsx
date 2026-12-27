"use client";

import { useRef, useState } from "react";
import { COLOR_SETS, COLORS_COOKIE, COLORS_COOKIE_AGE, type ColorSetId } from "@/lib/colors";

// The page changes at once, and the cookie makes the server send the same colors next time.
// src/proxy.ts sends the cookie back on every page, which is what makes it last on Safari.
function apply(id: ColorSetId) {
  const set = COLOR_SETS.find((s) => s.id === id)!;
  const page = window.document;
  page.documentElement.dataset.colors = id;
  page.querySelector('meta[name="theme-color"]')?.setAttribute("content", set.ground);
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  page.cookie = `${COLORS_COOKIE}=${id}; Path=/; Max-Age=${COLORS_COOKIE_AGE}; SameSite=Lax${secure}`;
}

export function ColorPicker({ current }: { current: ColorSetId }) {
  const [picked, setPicked] = useState<ColorSetId>(current);

  const group = useRef<HTMLDivElement>(null);

  function pick(id: ColorSetId) {
    setPicked(id);
    apply(id);
  }

  // A radio group is one stop for the Tab key, and the arrow keys move the choice.
  function onKeyDown(e: React.KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const at = COLOR_SETS.findIndex((s) => s.id === picked);
    const next = COLOR_SETS[(at + step + COLOR_SETS.length) % COLOR_SETS.length];
    pick(next.id);
    group.current?.querySelector<HTMLElement>(`[data-set="${next.id}"]`)?.focus();
  }

  return (
    <div ref={group} role="radiogroup" aria-label="Colors" onKeyDown={onKeyDown} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {COLOR_SETS.map((set) => {
        const on = set.id === picked;
        return (
          <button
            key={set.id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={set.name}
            data-set={set.id}
            tabIndex={on ? 0 : -1}
            onClick={() => pick(set.id)}
            className={`flex min-h-11 flex-col gap-2 rounded-2xl border-2 border-ink bg-white p-2.5 text-left text-sm font-bold outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/40 ${on ? "shadow-hard-sm" : "opacity-80 hover:opacity-100"}`}
          >
            {/* The swatches show the set itself, so they keep their own colors whichever set is on. */}
            <span aria-hidden className="flex h-9 overflow-hidden rounded-xl border-2 border-ink">
              {set.swatches.map((c) => (
                <span key={c} className="flex-1" style={{ backgroundColor: c }} />
              ))}
            </span>
            <span className="flex items-center justify-between gap-2">
              {set.name}
              {on && (
                <span aria-hidden className="chip bg-sun text-ink">
                  On
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

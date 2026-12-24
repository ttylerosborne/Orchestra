"use client";

import { useState } from "react";
import { COLOR_SETS, COLORS_COOKIE, type ColorSetId } from "@/lib/colors";

// The page changes at once, and the cookie makes the server send the same colors next time.
function apply(id: ColorSetId) {
  const set = COLOR_SETS.find((s) => s.id === id)!;
  const page = window.document;
  page.documentElement.dataset.colors = id;
  page.querySelector('meta[name="theme-color"]')?.setAttribute("content", set.ground);
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  page.cookie = `${COLORS_COOKIE}=${id}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function ColorPicker({ current }: { current: ColorSetId }) {
  const [picked, setPicked] = useState<ColorSetId>(current);

  function pick(id: ColorSetId) {
    setPicked(id);
    apply(id);
  }

  return (
    <div role="radiogroup" aria-label="Colors" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {COLOR_SETS.map((set) => {
        const on = set.id === picked;
        return (
          <button
            key={set.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => pick(set.id)}
            className={`flex min-h-11 flex-col gap-2 rounded-2xl border-2 border-ink bg-white p-2.5 text-left text-sm font-bold ${on ? "shadow-hard-sm" : "opacity-80 hover:opacity-100"}`}
          >
            {/* The swatches show the set itself, so they keep their own colors whichever set is on. */}
            <span aria-hidden className="flex h-9 overflow-hidden rounded-xl border-2 border-ink">
              {set.swatches.map((c) => (
                <span key={c} className="flex-1" style={{ backgroundColor: c }} />
              ))}
            </span>
            <span className="flex items-center justify-between gap-2">
              {set.name}
              {on && <span className="chip bg-sun text-ink">On</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

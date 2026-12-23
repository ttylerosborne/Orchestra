"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type Ref } from "react";
import { flushSync } from "react-dom";
import { tokenAt, type Token } from "@/lib/suggest-token";

export type Suggestion = { insert: string; label: string; detail?: string };
export type SuggestSource = (query: string) => Suggestion[] | Promise<Suggestion[]>;

/** Where the list goes, in pixels from the top or bottom of the box. */
type Spot = { top?: number; bottom?: number; maxHeight: number };

const isMatch = (o: Suggestion, query: string) =>
  `${o.label} ${o.insert}`.toLowerCase().includes(query.replace(/^(task|doc):/i, "").trim().toLowerCase());

const LIST_HEIGHT = 240;

/** A spot just under the line being typed, or above it when the keyboard or the screen's edge is in the way. */
function spotAtCursor(el: HTMLTextAreaElement, index: number): Spot {
  // A textarea doesn't say where its text is, so lay the same text out in a hidden copy and measure that.
  const style = getComputedStyle(el);
  const copy = document.createElement("div");
  for (const p of ["font", "letterSpacing", "tabSize", "padding", "borderWidth", "borderStyle", "boxSizing"] as const) copy.style[p] = style[p];
  Object.assign(copy.style, { position: "absolute", visibility: "hidden", top: "0", left: "0", whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  copy.style.width = `${el.offsetWidth}px`;
  copy.textContent = el.value.slice(0, index);
  const mark = document.createElement("span");
  mark.textContent = "#";
  copy.append(mark);
  document.body.append(copy);
  const line = mark.offsetHeight;
  const top = Math.min(Math.max(mark.offsetTop - el.scrollTop, 0), Math.max(el.offsetHeight - line, 0));
  copy.remove();

  const vv = window.visualViewport;
  const screenTop = vv?.offsetTop ?? 0;
  const screenBottom = screenTop + (vv?.height ?? window.innerHeight);
  const lineTop = el.getBoundingClientRect().top + top;
  const above = lineTop - screenTop - 8;
  const below = screenBottom - lineTop - line - 8;
  if (below >= LIST_HEIGHT || below >= above) return { top: top + line + 4, maxHeight: Math.min(LIST_HEIGHT, below) };
  return { bottom: el.offsetHeight - top + 4, maxHeight: Math.min(LIST_HEIGHT, above) };
}

/**
 * A textarea that offers suggestions when one of the trigger characters is typed.
 * The list sits above the box, or at the line being typed with placement="cursor", for tall boxes.
 * Arrow keys move, Enter or Tab inserts, Escape closes, and tapping works too.
 */
export function SuggestTextarea({
  value,
  onValueChange,
  sources,
  placement = "above",
  onKeyDown,
  ref,
  ...props
}: Omit<ComponentProps<"textarea">, "value" | "onChange" | "ref"> & {
  value: string;
  onValueChange: (value: string) => void;
  sources: Record<string, SuggestSource>;
  placement?: "above" | "cursor";
  ref?: Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [token, setToken] = useState<Token | null>(null);
  const [found, setFound] = useState<{ token: Token; options: Suggestion[]; spot?: Spot } | null>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const source = token && sources[token.trigger];
    if (!token || !source) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const options = await Promise.resolve(source(token.query)).catch(() => []);
      if (stale) return;
      const el = box.current?.querySelector("textarea");
      setFound({ token, options, spot: el && placement === "cursor" ? spotAtCursor(el, token.start) : undefined });
      setActive(0);
    }, 100);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [token, sources, placement]);

  // While the next search runs, keep showing the last results for the same trigger.
  const options = token && found?.token.start === token.start ? found.options : [];

  const read = (el: HTMLTextAreaElement) => {
    const next = el.selectionStart === el.selectionEnd ? tokenAt(el.value, el.selectionStart) : null;
    setToken((prev) => (prev?.start === next?.start && prev?.query === next?.query && prev?.trigger === next?.trigger ? prev : next));
  };

  const choose = (option: Suggestion) => {
    const el = box.current?.querySelector("textarea");
    if (!el || !token) return;
    const before = value.slice(0, token.start) + option.insert + " ";
    // Put the text in the box now, so the cursor is in place before the next key arrives.
    flushSync(() => {
      onValueChange(before + value.slice(el.selectionStart).replace(token.trigger === "[[" ? /^(\]\])? ?/ : /^ /, ""));
      setToken(null);
    });
    el.focus();
    el.setSelectionRange(before.length, before.length);
  };

  return (
    <div ref={box} className="relative">
      {options.length > 0 && (
        <ul
          id={id}
          role="listbox"
          aria-label="Suggestions"
          style={found?.spot}
          className={`absolute inset-x-0 z-20 max-w-md ${found?.spot ? "" : "bottom-full mb-1 max-h-60"} overflow-y-auto rounded-lg border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900`}
        >
          {options.map((o, i) => (
            <li
              key={o.insert}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerDown={(e) => e.preventDefault()} // keep the keyboard open
              onClick={() => choose(o)}
              className={`flex cursor-pointer items-baseline gap-2 px-3 py-2 text-sm ${i === active ? "bg-indigo-50 dark:bg-indigo-950" : ""}`}
            >
              <span className="truncate">{o.label}</span>
              {o.detail && <span className="shrink-0 text-xs text-zinc-500">{o.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      <textarea
        {...props}
        ref={ref}
        value={value}
        aria-autocomplete="list"
        aria-controls={options.length ? id : undefined}
        aria-activedescendant={options.length ? `${id}-${active}` : undefined}
        onChange={(e) => {
          onValueChange(e.target.value);
          read(e.target);
        }}
        onSelect={(e) => read(e.currentTarget)}
        onBlur={() => setToken(null)}
        onKeyDown={(e) => {
          if (options.length && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (step) {
              e.preventDefault();
              return setActive((active + step + options.length) % options.length);
            }
            // "#12" is already a link, so Enter is a new line there, unless the arrows picked something. The list can also
            // lag behind fast typing, and Enter must not insert a leftover that doesn't match.
            const typed = token?.trigger === "#" && active === 0 && /^\d+$/.test(token.query);
            const matches = found?.token === token || isMatch(options[active], token!.query);
            if ((e.key === "Enter" && !typed && matches) || (e.key === "Tab" && matches)) {
              e.preventDefault();
              return choose(options[active]);
            }
            if (e.key === "Escape") {
              e.preventDefault();
              return setToken(null);
            }
          }
          onKeyDown?.(e);
        }}
      />
    </div>
  );
}

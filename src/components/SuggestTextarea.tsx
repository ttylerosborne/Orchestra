"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type Ref } from "react";
import { flushSync } from "react-dom";

export type Suggestion = { insert: string; label: string; detail?: string };
export type SuggestSource = (query: string) => Suggestion[] | Promise<Suggestion[]>;

type Token = { trigger: string; query: string; start: number };

/** The "@cla" or "#porch li" being typed at the cursor, if any. Only # searches may hold spaces. */
function tokenAt(text: string, caret: number): Token | null {
  const match = /(?:^|[\s(])([@#])([^\s@#][^@#\n]{0,60})?$/.exec(text.slice(0, caret));
  if (!match) return null;
  const [, trigger, query = ""] = match;
  if (trigger === "@" && /\s/.test(query)) return null;
  if (/^\d+\s/.test(query)) return null; // "#12 " is finished
  return { trigger, query, start: caret - query.length - 1 };
}

/**
 * A textarea that offers suggestions when one of the trigger characters is typed.
 * Arrow keys move, Enter or Tab inserts, Escape closes, and tapping works too.
 */
export function SuggestTextarea({
  value,
  onValueChange,
  sources,
  onKeyDown,
  ref,
  ...props
}: Omit<ComponentProps<"textarea">, "value" | "onChange" | "ref"> & {
  value: string;
  onValueChange: (value: string) => void;
  sources: Record<string, SuggestSource>;
  ref?: Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [token, setToken] = useState<Token | null>(null);
  const [found, setFound] = useState<{ token: Token; options: Suggestion[] } | null>(null);
  const [active, setActive] = useState(0);

  // On a slow connection someone can type before the page's code has loaded. React doesn't hear about that text, so take it over.
  useEffect(() => {
    const early = box.current?.querySelector("textarea")?.value;
    if (early && early !== value) onValueChange(early);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page's code takes over
  }, []);

  useEffect(() => {
    const source = token && sources[token.trigger];
    if (!token || !source) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const options = await Promise.resolve(source(token.query)).catch(() => []);
      if (stale) return;
      setFound({ token, options });
      setActive(0);
    }, 100);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [token, sources]);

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
      onValueChange(before + value.slice(el.selectionStart).replace(/^ /, ""));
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
          className="absolute inset-x-0 bottom-full z-20 mb-1 max-h-60 overflow-y-auto rounded-lg border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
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
            if (e.key === "Enter" || e.key === "Tab") {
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

"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type Ref } from "react";
import { tokenAt, type Token } from "@/lib/suggest-token";

export type Suggestion = { insert: string; label: string; detail?: string };
export type SuggestSource = (query: string) => Suggestion[] | Promise<Suggestion[]>;

/** Where the list goes, in pixels from the top or bottom of the box. */
type Spot = { top?: number; bottom?: number; maxHeight: number };

const splitKind = (query: string) => {
  const [, kind = "", words] = /^(?:(task|doc):)?(.*)$/i.exec(query.toLowerCase())!;
  return { kind, words: words.trim() };
};

/** Whether a result found for an earlier search is also what this one asks for. */
function stillMatches(o: Suggestion, earlier: string, query: string): boolean {
  const { kind, words } = splitKind(query);
  return words !== "" && kind === splitKind(earlier).kind && `${o.label} ${o.insert}`.toLowerCase().includes(words);
}

const LIST_HEIGHT = 240;

/** A spot just under the line being typed, or above the token when the keyboard or the screen's edge is in the way. */
function spotAtCursor(el: HTMLTextAreaElement, start: number): Spot {
  // A textarea doesn't say where its text is, so lay the same text out in a hidden copy and measure that.
  const style = getComputedStyle(el);
  const copy = document.createElement("div");
  for (const p of ["font", "letterSpacing", "tabSize", "padding", "borderWidth", "borderStyle"] as const) copy.style[p] = style[p];
  Object.assign(copy.style, { boxSizing: "border-box", position: "absolute", visibility: "hidden", top: "0", left: "0", whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  // Without the scrollbar, which leaves the text less room.
  copy.style.width = `${el.clientWidth + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)}px`;
  const first = document.createElement("span");
  first.textContent = el.value[start];
  const cursor = document.createElement("span");
  cursor.textContent = "\u200b";
  copy.append(el.value.slice(0, start), first, el.value.slice(start + 1, el.selectionStart), cursor);
  document.body.append(copy);
  const line = first.offsetHeight;
  const inBox = (y: number) => Math.min(Math.max(y - el.scrollTop, 0), Math.max(el.offsetHeight - line, 0));
  // A search can wrap, so the token's line and the cursor's line can differ.
  const top = inBox(first.offsetTop);
  const bottom = inBox(cursor.offsetTop) + line;
  copy.remove();

  const vv = window.visualViewport;
  const screenTop = vv?.offsetTop ?? 0;
  const screenBottom = screenTop + (vv?.height ?? window.innerHeight);
  const boxTop = el.getBoundingClientRect().top;
  const above = boxTop + top - screenTop - 8;
  const below = screenBottom - boxTop - bottom - 8;
  if (below >= LIST_HEIGHT || below >= above) return { top: bottom + 4, maxHeight: Math.min(LIST_HEIGHT, below) };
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

  // On a slow connection someone can type before the page's code has loaded. React doesn't hear about that text, so take it over.
  useEffect(() => {
    const early = box.current?.querySelector("textarea")?.value;
    // The browser turns Windows line endings into plain ones. That is not someone typing.
    if (early && early !== value.replace(/\r\n?/g, "\n")) onValueChange(early);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page's code takes over
  }, []);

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
  const options = token && found?.token.start === token.start && found.token.trigger === token.trigger ? found.options : [];

  // Only typing opens the list. Moving the cursor past a link that is already there must leave the arrows and Enter alone.
  const read = (el: HTMLTextAreaElement, typing: boolean) => {
    const next = el.selectionStart === el.selectionEnd ? tokenAt(el.value, el.selectionStart) : null;
    setToken((prev) => {
      if (prev?.start === next?.start && prev?.trigger === next?.trigger && prev?.query === next?.query) return prev;
      return typing ? next : null;
    });
  };

  const choose = (option: Suggestion) => {
    const el = box.current?.querySelector("textarea");
    if (!el || !token) return;
    // Inside an existing [[link]], replace all of it.
    const rest = (token.trigger === "[[" ? /^(?:[^[\]\n]*\]\])? ?/ : /^ ?/).exec(el.value.slice(el.selectionStart))![0];
    const end = el.selectionStart + rest.length;
    const text = option.insert + " ";
    setToken(null);
    // Cut off at the limit, #39 would turn into a link to #3.
    if (el.maxLength > 0 && el.value.length - (end - token.start) + text.length > el.maxLength) return;
    el.focus();
    el.setSelectionRange(token.start, end);
    // Insert it the way typing does, so undo works. This calls onChange.
    if (!document.execCommand("insertText", false, text)) {
      el.setRangeText(text, token.start, end, "end");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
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
              className={`flex cursor-pointer items-baseline gap-2 px-3 py-2 text-sm max-md:py-3 ${i === active ? "bg-indigo-50 dark:bg-indigo-950" : ""}`}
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
          setActive(0); // what the arrows picked belongs to the earlier search
          read(e.target, true);
        }}
        onSelect={(e) => read(e.currentTarget, false)}
        onBlur={() => setToken(null)}
        onKeyDown={(e) => {
          if (options.length && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (step) {
              e.preventDefault();
              const next = (active + step + options.length) % options.length;
              document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
              return setActive(next);
            }
            // "#12" is already a link, so Enter is a new line there, unless the arrows picked something. The list can also
            // lag behind fast typing, and Enter must not insert a leftover that doesn't match.
            const typed = token?.trigger === "#" && active === 0 && /^\d+$/.test(token.query);
            const matches = found!.token === token || stillMatches(options[active], found!.token.query, token!.query);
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

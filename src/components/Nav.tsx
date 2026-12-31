"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ListDot } from "@/components/ListColor";
import { useKeyboard } from "@/lib/use-keyboard";
import { useUnread } from "@/components/UnreadReplies";
import { OPEN_PALETTE } from "@/lib/palette";
import type { ListColor } from "@/lib/schemas";

type NavList = { id: string; name: string; color: ListColor | null; open_count: number };

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

const ICONS: Record<string, React.ReactNode> = {
  Today: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  "Needs me": (
    <>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z" />
    </>
  ),
  Feed: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  Lists: (
    <>
      <path d="M9 6h12M9 12h12M9 18h12" />
      <path d="m3 6 1.2 1.2L6.5 5M3 12l1.2 1.2L6.5 11M3 18l1.2 1.2L6.5 17" />
    </>
  ),
  Docs: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13h8M8 17h6" />
    </>
  ),
  Search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  Settings: (
    <>
      <path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="8" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </>
  ),
};

function Icon({ name }: { name: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[22px] shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name]}
    </svg>
  );
}

/** Unread agent replies on Feed, and open questions on Needs me. */
function NavCount({ href, id, className }: { href: string; id?: string; className: string }) {
  const { count, open_requests } = useUnread().summary;
  const [n, what, testId] = href === "/feed" ? [count, "unread", "feed-count"] : href === "/needs-me" ? [open_requests, "open", "needs-me-count"] : [0, "", ""];
  if (!n) return null;
  return (
    // On a tab the link has the count as its description, so VoiceOver shouldn't read it a second time.
    <span id={id} aria-hidden={id ? true : undefined} data-testid={testId} className={`rounded-full border-2 border-ink bg-white px-1.5 text-xs font-bold leading-4 text-ink ${className}`}>
      {n > 99 ? "99+" : n}
      <span className="sr-only"> {what}</span>
    </span>
  );
}

/** Focus only. Following the link would add a history entry that Next.js can't go back to. */
function skipToPage(e: React.MouseEvent) {
  e.preventDefault();
  const content = document.getElementById("content");
  if (!content) return;
  // Only while it is needed, or a click on any text would move the focus here.
  content.tabIndex = -1;
  content.addEventListener("blur", () => content.removeAttribute("tabindex"), { once: true });
  content.focus();
}

export function Sidebar({ lists }: { lists: NavList[] }) {
  const path = usePathname();
  const item = (href: string, label: string, list?: NavList) => (
    <Link
      aria-current={isActive(path, href) ? "page" : undefined}
      key={href}
      href={href}
      className={`flex items-center justify-between rounded-2xl border-2 px-3 py-1.5 text-sm font-bold touch:min-h-11 ${
        isActive(path, href) ? "border-ink bg-sun" : "border-transparent hover:bg-zinc-100"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        {list && <ListDot color={list.color} />}
        <span className="truncate">{label}</span>
      </span>
      {list?.open_count ? <span className="text-xs text-zinc-500">{list.open_count}</span> : null}
      <NavCount href={href} className="ml-1" />
    </Link>
  );
  return (
    <nav aria-label="Main" className="hidden w-64 shrink-0 flex-col gap-1 p-5 pr-1 md:flex">
      <a href="#content" onClick={skipToPage} className="sr-only focus:not-sr-only focus:rounded-2xl focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:font-bold">
        Skip to the page
      </a>
      <div className="px-3 pb-4 pt-2 font-display text-3xl font-extrabold tracking-tight">Orchestra</div>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE))}
        className="mb-2 flex items-center justify-between rounded-full border-2 border-ink bg-white px-4 py-2 text-sm font-bold text-zinc-500 touch:min-h-11 shadow-hard-sm hover:bg-sun hover:text-ink"
      >
        <span>Jump to</span>
        <kbd className="font-sans text-xs">⌘K</kbd>
      </button>
      {item("/search", "Search")}
      {item("/", "Today")}
      {item("/needs-me", "Needs me")}
      {item("/feed", "Feed")}
      {item("/docs", "Docs")}
      <div className="mt-5 flex items-center justify-between px-3 pb-1 font-display text-base font-extrabold">
        <span>Lists</span>
        <Link href="/lists" className="tap font-sans text-xs font-bold text-zinc-500 hover:text-ink">
          Manage
        </Link>
      </div>
      {lists.map((l) => item(`/lists/${l.id}`, l.name, l))}
      <div className="mt-auto flex flex-col gap-1 pt-4">
        {item("/trash", "Trash")}
        {item("/settings", "Agents & settings")}
      </div>
    </nav>
  );
}

/** Settings on a phone, where the tab bar has room for six. */
export function SettingsLink() {
  return (
    <Link href="/settings" aria-label="Settings" className="-mr-2 flex size-11 items-center justify-center rounded-full hover:bg-zinc-100 md:hidden">
      <Icon name="Settings" />
    </Link>
  );
}

export function TabBar() {
  const path = usePathname();
  const keyboard = useKeyboard();
  const tabs = [
    { href: "/", label: "Today" },
    { href: "/needs-me", label: "Needs me" },
    { href: "/feed", label: "Feed" },
    { href: "/lists", label: "Lists" },
    { href: "/docs", label: "Docs" },
    { href: "/search", label: "Search" },
  ];
  return (
    <nav
      aria-label="Tabs"
      // Out of the way while typing. The iPhone can leave it floating above the keyboard, over the text.
      className={`fixed bottom-[calc(0.75rem+var(--safe-bottom))] left-[max(0.75rem,var(--safe-left))] right-[max(0.75rem,var(--safe-right))] z-10 gap-0.5 rounded-full bg-ink p-1.5 md:hidden ${keyboard ? "hidden" : "flex"}`}
    >
      {tabs.map((t) => {
        const active = t.href === "/lists" ? path.startsWith("/lists") || path.startsWith("/tasks") || path.startsWith("/trash") : isActive(path, t.href);
        return (
          <div key={t.href} className={`relative ${active ? "flex-none max-[389px]:flex-1" : "flex-1"}`}>
            <Link
              href={t.href}
              aria-label={t.label}
              aria-describedby={`tab-count-${t.label.replace(" ", "-")}`}
              aria-current={active ? "page" : undefined}
              className={`flex h-12 items-center justify-center gap-1.5 rounded-full text-sm font-bold ${active ? "bg-sun px-3 text-ink max-[389px]:px-0" : "text-white"}`}
            >
              <Icon name={t.label} />
              {/* Small phones have no room for the name, so the open tab is the yellow one. */}
              {active && <span className="max-[389px]:hidden">{t.label}</span>}
            </Link>
            {/* Next to the link and not in it, so the tab's name stays the word on it. */}
            <NavCount href={t.href} id={`tab-count-${t.label.replace(" ", "-")}`} className="pointer-events-none absolute left-1/2 top-0 -translate-y-1/4" />
          </div>
        );
      })}
    </nav>
  );
}

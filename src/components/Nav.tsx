"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ListDot } from "@/components/ListColor";
import { OPEN_PALETTE } from "@/lib/palette";
import type { ListColor } from "@/lib/schemas";

type NavList = { id: string; name: string; color: ListColor | null; open_count: number };

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

export function Sidebar({ lists }: { lists: NavList[] }) {
  const path = usePathname();
  const item = (href: string, label: string, list?: NavList) => (
    <Link
      key={href}
      href={href}
      className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-sm ${
        isActive(path, href) ? "bg-zinc-200/70 font-medium dark:bg-zinc-800" : "hover:bg-zinc-100 dark:hover:bg-zinc-900"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        {list && <ListDot color={list.color} />}
        <span className="truncate">{label}</span>
      </span>
      {list?.open_count ? <span className="text-xs text-zinc-400">{list.open_count}</span> : null}
    </Link>
  );
  return (
    <nav aria-label="Main" className="hidden w-60 shrink-0 flex-col gap-1 border-r border-zinc-200 bg-zinc-50 p-3 md:flex dark:border-zinc-800 dark:bg-zinc-950">
      <div className="px-2.5 pb-3 pt-1 text-base font-semibold tracking-tight">Orchestra</div>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE))}
        className="mb-1 flex items-center justify-between rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-sm text-zinc-500 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700"
      >
        <span>Jump to</span>
        <kbd className="font-sans text-xs text-zinc-400">⌘K</kbd>
      </button>
      {item("/search", "Search")}
      {item("/", "Today")}
      {item("/feed", "Feed")}
      {item("/docs", "Docs")}
      <div className="mt-4 flex items-center justify-between px-2.5 text-xs font-medium uppercase tracking-wide text-zinc-400">
        <span>Lists</span>
        <Link href="/lists" className="normal-case hover:text-zinc-700 dark:hover:text-zinc-200">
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

export function TabBar() {
  const path = usePathname();
  const tabs = [
    { href: "/", label: "Today" },
    { href: "/feed", label: "Feed" },
    { href: "/lists", label: "Lists" },
    { href: "/docs", label: "Docs" },
    { href: "/search", label: "Search" },
    { href: "/settings", label: "Settings" },
  ];
  return (
    <nav
      aria-label="Tabs"
      className="fixed inset-x-0 bottom-0 z-10 flex border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden dark:border-zinc-800 dark:bg-zinc-950/95"
    >
      {tabs.map((t) => {
        const active = t.href === "/lists" ? path.startsWith("/lists") || path.startsWith("/tasks") || path.startsWith("/trash") : isActive(path, t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            className={`flex-1 py-3 text-center text-sm ${active ? "font-semibold text-indigo-600 dark:text-indigo-400" : "text-zinc-500"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

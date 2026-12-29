import Link from "next/link";
import { DUE_FILTERS, PRIORITY_FILTERS } from "@/lib/schemas";
import { DUE_LABEL, PRIORITY_LABEL, taskFiltersHref, type TaskFilterState } from "@/lib/task-filters";

function FilterLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className={`shrink-0 rounded-full border px-3 py-1.5 text-xs max-md:flex max-md:h-11 max-md:min-w-11 max-md:items-center max-md:justify-center ${
        active
          ? "border-indigo-600 bg-indigo-600 font-medium text-white"
          : "border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
      }`}
    >
      {children}
    </Link>
  );
}

/** Filters are plain links, so they live in the URL and a filtered view can be bookmarked. */
export function TaskFilters({ path, filters }: { path: string; filters: TaskFilterState }) {
  // On a phone each row scrolls sideways, so the filters stay two lines tall.
  const row = "-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0";
  const label = "w-12 shrink-0 text-xs text-zinc-500";
  return (
    <div className="mt-4 space-y-2">
      <div role="group" aria-label="Filter by priority" className={row}>
        <span className={label}>Priority</span>
        <FilterLink href={taskFiltersHref(path, { ...filters, priority: undefined })} active={!filters.priority}>
          All
        </FilterLink>
        {PRIORITY_FILTERS.map((p) => (
          <FilterLink key={p} href={taskFiltersHref(path, { ...filters, priority: p })} active={filters.priority === p}>
            {PRIORITY_LABEL[p]}
          </FilterLink>
        ))}
      </div>
      <div role="group" aria-label="Filter by due date" className={row}>
        <span className={label}>Due</span>
        <FilterLink href={taskFiltersHref(path, { ...filters, due: undefined })} active={!filters.due}>
          Any
        </FilterLink>
        {DUE_FILTERS.map((d) => (
          <FilterLink key={d} href={taskFiltersHref(path, { ...filters, due: d })} active={filters.due === d}>
            {DUE_LABEL[d]}
          </FilterLink>
        ))}
      </div>
    </div>
  );
}

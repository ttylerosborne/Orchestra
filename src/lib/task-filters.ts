import { DUE_FILTERS, PRIORITY_FILTERS, type DueFilter, type Priority, type PriorityFilter } from "./schemas";

export type TaskFilterState = { priority?: PriorityFilter; due?: DueFilter };

export const DUE_LABEL: Record<DueFilter, string> = { overdue: "Overdue", today: "Today", week: "This week", none: "No date" };
export const PRIORITY_LABEL: Record<PriorityFilter, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
  none: "None",
};

/** Reads filters from the URL. Anything it doesn't recognise is ignored, so an old bookmark still opens. */
export function parseTaskFilters(params: Record<string, string | string[] | undefined>): TaskFilterState {
  return {
    priority: PRIORITY_FILTERS.find((p) => p === params.priority),
    due: DUE_FILTERS.find((d) => d === params.due),
  };
}

export function taskFiltersHref(path: string, filters: TaskFilterState): string {
  const q = new URLSearchParams();
  if (filters.priority) q.set("priority", filters.priority);
  if (filters.due) q.set("due", filters.due);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** A task added while filters are on takes on what they ask for, so it shows up instead of vanishing. */
export function quickAddDefaults(
  filters: TaskFilterState,
  today: string,
): { priority?: Priority; dueDate?: string; placeholder: string; hint?: string } {
  const priority = filters.priority && filters.priority !== "none" ? filters.priority : undefined;
  const dueDate = filters.due === "today" || filters.due === "week" ? today : undefined;
  return {
    priority,
    dueDate,
    placeholder: `Add ${priority === "urgent" ? "an" : "a"} ${priority ? `${priority} priority ` : ""}task${dueDate ? " due today" : ""}`,
    hint: filters.due === "overdue" ? "New tasks have no due date, so they won't show under Overdue." : undefined,
  };
}

// The fixed sets of values the app works with, and their names on screen. The Zod schemas build on these.
// Components that run in the browser import from here and not from "@/lib/schemas", which would add Zod to every page.

export const STATUSES = ["todo", "doing", "waiting", "done"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  todo: "To do",
  doing: "Doing",
  waiting: "Waiting",
  done: "Done",
};

export const LIST_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type ListColor = (typeof LIST_COLORS)[number];

export const SEARCH_TYPES = ["task", "doc", "comment", "message"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export const NOTIFY_EVENTS = ["request", "reply", "mention", "failed"] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

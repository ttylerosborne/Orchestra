// Row shapes and filters shared across the data layer.
import type { Via } from "../db";
import type { DueFilter, ListColor, Priority, PriorityFilter, Status } from "../schemas";

export type Actor = {
  id: string;
  kind: "human" | "agent";
  handle: string;
  display_name: string;
  trigger_mode: "manual" | "poll" | "webhook";
  active: boolean;
};

export type List = { id: string; name: string; color: ListColor | null; position: number; archived: boolean; open_count: number };

export type Task = {
  id: string;
  number: number;
  list_id: string;
  list_name: string;
  parent_id: string | null;
  title: string;
  notes_md: string;
  status: Status;
  priority: Priority | null;
  due_date: string | null;
  position: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
  subtask_count: number;
  subtask_done: number;
};

/** A task in the trash. Subtasks deleted along with it are counted, not listed. */
export type DeletedTask = Task & {
  list_archived: boolean;
  deleted_at: string;
  deleted_by: Pick<Actor, "id" | "handle" | "display_name" | "kind">;
  deleted_subtask_count: number;
};

export type Comment = { id: string; task_id: string; body_md: string; created_at: string; author: Pick<Actor, "id" | "handle" | "display_name" | "kind"> };

export type DocSummary = {
  id: string;
  number: number;
  title: string;
  list_id: string | null;
  list_name: string | null;
  body_length: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  created_by: string;
  updated_by: string;
  updated_by_actor: Pick<Actor, "id" | "handle" | "display_name" | "kind">;
};

export type Doc = DocSummary & { body_md: string };

export type DocFilter = {
  listId?: string;
  title?: string; // exact, ignoring case
  q?: string;
  deleted?: boolean; // true = only deleted docs
  limit?: number;
};

export type Activity = {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string;
  changes: Record<string, { from: unknown; to: unknown }>;
  via: Via;
  created_at: string;
  actor: Pick<Actor, "handle" | "display_name" | "kind">;
};

export type TaskFilter = {
  listId?: string;
  parentId?: string | null; // null = top-level only; undefined = any
  statuses?: Status[];
  priorities?: PriorityFilter[];
  due?: DueFilter;
  dueOnOrBefore?: string;
  /** "priority" (the default) puts urgent and soon-due first. "manual" is the order Tyler dragged tasks into. */
  sort?: "priority" | "manual";
  q?: string;
  limit?: number;
};

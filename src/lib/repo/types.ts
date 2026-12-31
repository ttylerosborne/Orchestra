// Row shapes and filters shared across the data layer.
import type { Via } from "../db";
import type { AboutType, DueFilter, ErrorSource, ListColor, MentionStatus, Priority, PriorityFilter, RequestKind, RequestStatus, SearchType, Status, TriggerMode } from "../schemas";

export type Actor = {
  id: string;
  kind: "human" | "agent";
  handle: string;
  display_name: string;
  trigger_mode: TriggerMode;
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

export type ActorRef = Pick<Actor, "id" | "handle" | "display_name" | "kind">;

export type Message = {
  id: string;
  body_md: string;
  reply_to_id: string | null;
  thread_id: string | null; // the top message of the thread, null on a top message
  hop_count: number;
  request_id: string | null; // the question this answers, when Tyler answered one
  created_at: string;
  author: ActorRef;
  mentions: { id: string; status: MentionStatus; last_error: string | null; actor: ActorRef }[];
};

export type Thread = { message: Message; replies: Message[]; last_activity_at: string };

export type InboxItem = {
  id: string;
  status: MentionStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
  delivered_at: string | null;
  seen_at: string | null;
  replied_at: string | null;
  message: Message;
  reply_to: Message | null; // what the message answers, for context
};

export type FileOwner = { type: "task" | "doc"; id: string };

export type Attachment = {
  id: string;
  owner_type: FileOwner["type"];
  owner_id: string;
  filename: string;
  mime: string;
  size_bytes: number;
  created_at: string;
  uploaded_by: Pick<Actor, "id" | "handle" | "display_name" | "kind">;
};

export type DocSummary = {
  id: string;
  number: number;
  title: string;
  list_id: string | null;
  list_name: string | null;
  body_length: number;
  body_hash: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  created_by: string;
  updated_by: string;
  updated_by_actor: Pick<Actor, "id" | "handle" | "display_name" | "kind">;
};

export type Doc = DocSummary & { body_md: string };

/** The doc with the rules for agents. summary is the part every agent is sent when it connects. */
export type Guide = Pick<Doc, "id" | "number" | "title" | "updated_at"> & { summary: string };

export type DocFilter = {
  listId?: string;
  title?: string; // exact, ignoring case
  q?: string;
  deleted?: boolean; // true = only deleted docs
  limit?: number;
  cursor?: string;
};

export type Activity = {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string;
  changes: Record<string, { from: unknown; to: unknown }>;
  via: Via;
  /** Which of the owner's devices it was made on, when it came from one through the API. */
  device: string | null;
  created_at: string;
  actor: Pick<Actor, "handle" | "display_name" | "kind">;
};

/** What a change feed entry carries for each type, as it is now. */
export type ChangeItems = {
  list: Omit<List, "open_count">;
  task: Omit<Task, "list_name" | "subtask_count" | "subtask_done">;
  comment: Comment;
  attachment: Attachment;
  doc: Omit<DocSummary, "list_name">;
  message: Message;
  request: Omit<OwnerRequest, "about"> & { about: Omit<OwnerRequest["about"], "title" | "deleted"> };
};

/** One thing that changed. Item is null when it was deleted. */
export type Change = {
  [T in keyof ChangeItems]: {
    type: T;
    id: string;
    action: "created" | "updated" | "deleted";
    item: ChangeItems[T] | null;
    via: Via;
    changed_at: string;
    actor: ActorRef;
  };
}[keyof ChangeItems];

export type DocHistoryEntry = Activity & { edited_body: boolean };

export type DocVersion = { entry_id: number; body_md: string; replaced_at: string; replaced_by: Activity["actor"] };

export type Backlink = { type: "task" | "doc"; id: string; number: number; title: string };

/** A question an agent asked the owner. */
export type OwnerRequest = {
  id: string;
  kind: RequestKind;
  question: string;
  choices: string[];
  status: RequestStatus;
  answer: string | null;
  about: { type: AboutType; id: string; number: number | null; title: string; deleted: boolean };
  asked_by: ActorRef;
  created_at: string;
  answered_at: string | null;
  answer_message_id: string | null;
};

/** With what to tell the owner when the agent does not have the answer yet, for example "is paused". */
export type DeliveredRequest = OwnerRequest & { delivery_note: string | null };

/** What waits for the owner: agent replies he has not read and questions he has not answered. How many, and the id of the newest. */
export type UnreadSummary = { count: number; newest: string | null; open_requests: number; newest_request: string | null };

export type TodayView = { date: string; open_requests: number; agent_replies: Message[]; overdue: Task[]; due_today: Task[]; doing: Task[]; waiting: Task[] };

export type TaskFilter = {
  listId?: string;
  parentId?: string | null; // null = top-level only; undefined = any
  statuses?: Status[];
  priorities?: PriorityFilter[];
  due?: DueFilter;
  dueOnOrBefore?: string;
  /** "priority" (the default) puts urgent and soon-due first. "manual" is the order Tyler dragged tasks into. "finished" puts the last completed first. */
  sort?: "priority" | "manual" | "finished";
  q?: string;
  limit?: number;
  cursor?: string;
};

export type SearchResult = {
  type: SearchType;
  id: string;
  title: string; // a comment or message has no title of its own, so this says what it is
  snippet: string; // plain text around the match, never HTML
  snippet_marks: [number, number][]; // [start, end) positions in snippet of the matched words
  url: string; // where it opens in the web app
  rank: number;
  exact: boolean; // true when a typed task number led straight here
  at: string; // last change for a task or doc, time written for a comment or message
  number: number | null; // task or doc number
  status: Status | null; // of the task, or of the task a comment is on
  list: { id: string; name: string } | null;
  task: { id: string; number: number; title: string } | null; // the task a comment is on
  author: ActorRef | null; // who wrote a comment or message
};

export type SearchResponse = {
  query: string;
  loosened_to: string | null; // the shorter query that was used when the one typed found nothing
  results: SearchResult[];
  counts: Record<SearchType, number>; // every match of each kind, whatever the type filter and the page
  has_more: boolean;
};

/** One thing that went wrong. route is a pattern or the name of an MCP tool, and actor is null when nobody was signed in. */
export type LoggedError = {
  id: number;
  at: string;
  source: ErrorSource;
  route: string;
  status: number;
  code: string;
  message: string;
  actor: ActorRef | null;
};

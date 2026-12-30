// Decides what an import would do, from the backup, the choices file and what is in Orchestra now. Writes nothing.
// docs/import/mapping.md explains the rules in words. Change both together.
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { parseRefs, unlinkNumbers, type Ref } from "../../src/lib/refs";
import type { Imported, ImportList, ImportTask, NewImportComment, NewImportTask } from "../../src/lib/repo";
import { STATUSES } from "../../src/lib/schemas";
import type { Backup, ClickUpComment, ClickUpTask, ClickUpUser } from "./backup";
import { clean, closeFence, fieldText, MAX_NOTES, oneLine, toComments, toDue, toMarkdown, toNotes, toPriority, toStatus } from "./convert";

export const SOURCE = "clickup";
/** Stands in for everyone the choices file calls "other". */
export const OTHER = { handle: "clickup", name: "From ClickUp" };

const person = z.union([
  z.literal("me"),
  z.literal("other"),
  z.strictObject({ handle: z.string().regex(/^(?!(?:me|other|clickup)$)[a-z0-9][a-z0-9_-]{0,31}$/), name: z.string().trim().min(1).max(80) }),
]);
/** The choices file: what happens to each list, and who each ClickUp person is here. It names private things, so it stays out of this repo. */
export const choicesSchema = z.strictObject({
  lists: z.record(z.string(), z.strictObject({ do: z.enum(["import", "archive", "skip"]), name: z.string().trim().min(1).max(120).optional(), note: z.string().optional() })),
  people: z.record(z.string(), person),
  statuses: z.record(z.string().toLowerCase(), z.enum(STATUSES)).default({}),
});
export type Choices = z.infer<typeof choicesSchema>;

type Kept = "create" | "update" | "same" | "kept";
export type Plan = {
  /** Reasons an import can't run. */
  blockers: string[];
  people: { handle: string; name: string }[];
  lists: { create: ImportList[]; update: ImportList[] };
  tasks: { create: NewTask[]; update: { task: ImportTask; by: string; refs: Ref[] }[] };
  comments: NewComment[];
  /** One line per list, for the report. */
  perList: { name: string; does: string; tasks: Record<Kept, number>; comments: number }[];
  /** Everything worth a look, grouped by what it is. */
  notes: Map<string, string[]>;
};
/** The author is a handle until the import knows everyone's id. "me" is the owner. */
export type NewTask = Omit<NewImportTask, "created_by"> & { by: string };
export type NewComment = Omit<NewImportComment, "author_id"> & { by: string };

const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const nameOf = (u: ClickUpUser) => oneLine(u?.username ?? "") || "Someone";
const FIELDS = ["list_id", "parent_id", "title", "notes_md", "status", "priority", "due_date"] as const;
const sameTask = (a: ImportTask, b: ImportTask) =>
  FIELDS.every((f) => a[f] === b[f]) && (a.completed_at?.getTime() ?? null) === (b.completed_at?.getTime() ?? null);

export function planImport(backup: Backup, choices: Choices, now: Imported, reserve: number[], incomplete = false): Plan {
  const plan: Plan = { blockers: [], people: [], lists: { create: [], update: [] }, tasks: { create: [], update: [] }, comments: [], perList: [], notes: new Map() };
  const note = (what: string, which: string) => plan.notes.set(what, [...(plan.notes.get(what) ?? []), which]);

  // The backup has to be whole, and every list needs a decision.
  for (const row of backup.manifest.lists) {
    const got = backup.lists.find((l) => l.id === row.id);
    if (!got) plan.blockers.push(`List ${row.id} is in the manifest but has no folder`);
    else if (got.tasks.length !== row.tasks) plan.blockers.push(`List "${row.name}" should have ${row.tasks} tasks, and ${got.tasks.length} are in the folder`);
  }
  const lost = backup.manifest.failures.filter((f) => f.task !== undefined).map((f) => String(f.task));
  if (lost.length && !incomplete) plan.blockers.push(`${lost.length} tasks couldn't be copied from ClickUp (${lost.slice(0, 10).join(", ")}). Run the export again, or add --incomplete to go on without them`);
  for (const f of backup.manifest.failures) note("Failed to copy from ClickUp, so not in the backup", Object.entries(f).map(([k, v]) => `${k}: ${v}`).join(", "));
  for (const l of backup.lists) if (!Object.hasOwn(choices.lists, l.id)) plan.blockers.push(`List "${l.name}" (${l.id}) has no decision in the choices file`);
  for (const id of Object.keys(choices.lists)) if (!backup.lists.some((l) => l.id === id)) note("In the choices file but not in the backup", `list ${id}`);

  // Lists
  const listIds = new Map<string, string>();
  const oldLists = new Map(now.lists.map((l) => [l.source_id, l]));
  const wanted = backup.lists.filter((l) => choices.lists[l.id] && choices.lists[l.id].do !== "skip");
  for (const l of wanted) {
    const choice = choices.lists[l.id];
    const old = oldLists.get(l.id);
    const row: ImportList = {
      id: old?.id ?? randomUUID(),
      source_id: l.id,
      name: choice.name ?? (oneLine(l.name).slice(0, 120).trim().toWellFormed() || "Untitled"),
      archived: choice.do === "archive",
    };
    listIds.set(l.id, row.id);
    if (!old) {
      plan.lists.create.push(row);
      if (now.own_lists.some((n) => n.toLowerCase() === row.name.toLowerCase())) note("Orchestra already has a list with this name, so there will be two", row.name);
    } else if (old.name !== row.name || old.archived !== row.archived) {
      if (old.edited) note("List changed in Orchestra since the last import, so left alone", old.name);
      else plan.lists.update.push(row);
    }
  }

  // People
  const isKnown = (u: ClickUpUser) => !u || Object.hasOwn(choices.people, u.id);
  /** Whose name something goes under. Only right for people the choices file knows, and the import stops at anyone else. */
  const by = (u: ClickUpUser): string => {
    const who = u && isKnown(u) ? choices.people[u.id] : "other";
    const handle = who === "me" ? "me" : who === "other" ? OTHER.handle : who.handle;
    return now.actors.some((a) => a.kind === "human" && a.handle === handle) ? "me" : handle;
  };
  const isOther = (u: ClickUpUser) => by(u) === OTHER.handle;

  // Which tasks come along. The export has each task once, in its own list's folder.
  const all = new Map<string, ClickUpTask>();
  for (const t of backup.lists.flatMap((l) => l.tasks)) all.set(t.id, t);
  const chosen = new Map<string, { t: ClickUpTask; home: string }>();
  for (const l of wanted) {
    for (const t of l.tasks) {
      if (chosen.has(t.id)) note("In the backup twice, so the second one is left out", t.id);
      else chosen.set(t.id, { t, home: l.id });
    }
  }
  const unknown = new Map<string, { name: string; count: number }>();
  for (const { t } of chosen.values()) {
    for (const u of [t.creator, ...t.comments.flatMap((c) => [c.user, ...c.replies.map((r) => r.user)])]) {
      const handle = by(u);
      if (u && !isKnown(u)) unknown.set(u.id, { name: nameOf(u), count: (unknown.get(u.id)?.count ?? 0) + 1 });
      else if (handle !== "me" && !now.actors.some((a) => a.handle === handle) && !plan.people.some((p) => p.handle === handle)) {
        const who = u && choices.people[u.id];
        plan.people.push(who && typeof who === "object" ? who : OTHER);
      }
    }
  }
  for (const [id, { name, count }] of unknown) plan.blockers.push(`${name} (${id}) wrote ${count} things and isn't under people in the choices file`);

  // What an earlier import made counts as well, even when it is skipped or gone from the backup now.
  const oldTasks = new Map(now.tasks.map((t) => [t.source_id, t]));
  const sourceIds = new Map(now.tasks.map((t) => [t.id, t.source_id]));
  for (const t of now.tasks) if (!chosen.has(t.source_id)) note("Imported before but not in this import, so left alone", `#${t.number} (${t.source_id})`);
  const isHere = (id: string) => chosen.has(id) || oldTasks.has(id);
  const titleOf = (id: string) => all.get(id)?.name ?? oldTasks.get(id)?.title ?? id;
  const parentOf = (id: string) => (all.has(id) ? all.get(id)!.parent : sourceIds.get(oldTasks.get(id)?.parent_id ?? ""));
  /** The ids of everything above a task, nearest first. */
  const above = (t: ClickUpTask): string[] => {
    const chain: string[] = [];
    for (let p = t.parent; p && p !== t.id && !chain.includes(p) && (all.has(p) || oldTasks.has(p)); p = parentOf(p)) chain.push(p);
    return chain;
  };
  const topOf = (t: ClickUpTask) => above(t).findLast(isHere);
  /** New, but under something that was deleted in Orchestra. Known up front, so nothing links to a task that won't be there. */
  const leftOut = new Set([...chosen.values()].filter(({ t }) => !oldTasks.has(t.id) && above(t).some((p) => oldTasks.get(p)?.deleted)).map(({ t }) => t.id));
  /** Subtasks from an earlier import that this one won't move, so their parent has to stay a normal task. */
  const keepsSubtasks = new Set(
    now.tasks
      .filter((s) => s.parent_id && !s.deleted)
      .filter((s) => !chosen.has(s.source_id) || oldTasks.get(topOf(chosen.get(s.source_id)!.t) ?? "")?.deleted)
      .map((s) => s.parent_id),
  );

  // Oldest first, so the numbers follow the order things were made in. Every id and number is known before any text is written.
  const inOrder = [...chosen.values()].sort((a, b) => a.t.date_created - b.t.date_created || (a.t.id < b.t.id ? -1 : 1));
  const ids = new Map<string, { id: string; number: number }>();
  const numbers = [...reserve];
  for (const { t } of inOrder) {
    if (leftOut.has(t.id)) continue;
    const old = oldTasks.get(t.id);
    ids.set(t.id, old ? { id: old.id, number: old.number } : { id: randomUUID(), number: numbers.shift() ?? 0 });
  }
  const places = new Map<string, number>();
  for (const l of wanted) {
    const sorted = [...l.tasks].sort((a, b) => (Number(a.orderindex) || 0) - (Number(b.orderindex) || 0) || a.date_created - b.date_created);
    sorted.forEach((t, i) => places.set(t.id, i));
  }

  const describe = (id: string) => {
    const here = ids.get(id) ?? oldTasks.get(id);
    if (here) return `#${here.number}`;
    const t = all.get(id);
    return t ? `"${unlinkNumbers(oneLine(t.name))}", which wasn't imported` : `a task that wasn't imported (https://app.clickup.com/t/${id})`;
  };

  /** What ClickUp knew that Orchestra has no place for, as a short list under the notes. */
  const details = (t: ClickUpTask, home: string, top: string | undefined, statusNote: string | null) => {
    const lines: string[] = [];
    const add = (label: string, value: string) => lines.push(`- ${label}: ${value}`);
    const text = (s: string) => unlinkNumbers(oneLine(s));
    if (statusNote) add("Status", text(statusNote));
    if (t.archived) add("Archived", "yes");
    const chain = above(t);
    const between = top ? chain.slice(0, chain.indexOf(top)) : chain;
    if (between.length) add("Was under", between.reverse().map((p) => text(titleOf(p))).join(" > "));
    else if (t.parent && !top) add("Was under", describe(t.parent));
    if (isOther(t.creator)) add("Created by", text(nameOf(t.creator)));
    if (t.assignees.some((a) => choices.people[a.id] !== "me")) add("Assigned to", t.assignees.map((a) => text(nameOf(a))).join(", "));
    if (t.tags.length) add("Tags", t.tags.map((x) => text(x.name)).join(", "));
    const otherLists = t.locations.filter((l) => l.id !== home).map((l) => l.name ?? all.get(l.id)?.name ?? l.id);
    if (otherLists.length) add("Also in", otherLists.map(text).join(", "));
    if (t.start_date) add("Start", toDue(t.start_date).date);
    const dueTime = t.due_date ? toDue(t.due_date).time : null;
    if (dueTime) add("Due at", dueTime);
    if (t.time_estimate) add("Estimate", `${Math.round(t.time_estimate / 60_000)} min`);
    const waits = t.dependencies.filter((d) => d.task_id === t.id).map((d) => describe(d.depends_on));
    const blocks = t.dependencies.filter((d) => d.depends_on === t.id).map((d) => describe(d.task_id));
    const linked = t.linked_tasks.map((l) => describe(l.task_id === t.id ? l.link_id : l.task_id));
    if (waits.length) add("Waits for", waits.sort().join(", "));
    if (blocks.length) add("Blocks", blocks.sort().join(", "));
    if (linked.length) add("Linked to", linked.sort().join(", "));
    const long: string[] = [];
    for (const f of t.custom_fields) {
      const value = fieldText(f);
      if (value === undefined) note(`Custom fields of type "${f.type}" can't be read, so left out`, `${t.id}: ${f.name}`);
      else if (value?.trim().includes("\n")) long.push(`**${text(f.name)}**\n\n${unlinkNumbers(closeFence(clean(value).trim()))}`);
      else if (value) add(text(f.name), text(value));
    }
    lines.push(`- [Open in ClickUp](${t.url && /^https:\/\/app\.clickup\.com\/[\w/.-]+$/.test(t.url) ? t.url : `https://app.clickup.com/t/${encodeURIComponent(t.id)}`})`);
    return [...long, `**From ClickUp**\n\n${lines.join("\n")}`].join("\n\n");
  };

  // Tasks. The ones without a parent first, because a subtask lives in whatever list its parent ends up in.
  const final = new Map<string, { id: string; list_id: string; parent_id: string | null; deleted: boolean }>(now.tasks.filter((t) => !chosen.has(t.source_id)).map((t) => [t.source_id, t]));
  const counts = new Map(wanted.map((l) => [l.id, { create: 0, update: 0, same: 0, kept: 0 } as Record<Kept, number>]));
  for (const { t, home } of [...inOrder.filter((x) => !topOf(x.t)), ...inOrder.filter((x) => topOf(x.t))]) {
    const old = oldTasks.get(t.id);
    const count = (k: Kept) => counts.get(home)![k]++;
    const label = `${t.id}: ${oneLine(t.name)}`;
    const top = topOf(t);
    const parent = top === undefined ? undefined : final.get(top);
    if (leftOut.has(t.id)) {
      note("New in ClickUp under a task that was deleted in Orchestra, so left out", label);
      count("kept");
      continue;
    }
    if (old?.deleted || (old && parent?.deleted)) {
      final.set(t.id, old);
      note(old.deleted ? "Deleted in Orchestra, so not brought back" : "Moved in ClickUp under a task that was deleted in Orchestra, so left alone", label);
      count("kept");
      continue;
    }
    const { id, number } = ids.get(t.id)!;
    // Someone made the parent a subtask in Orchestra, and subtasks only go one level deep.
    const tooDeep = Boolean(parent?.parent_id);
    if (tooDeep) note("Its parent became a subtask in Orchestra, so this is a normal task", label);
    const parentRow = tooDeep ? undefined : parent;

    const chain = above(t);
    if (top && chain.indexOf(top) > 0) note("Deeper than one level, so moved up. The notes say where it was", label);
    if (t.parent && !top) note("Its parent isn't imported, so this is a normal task", label);
    if (parentRow && parentRow.list_id !== listIds.get(home)) note("Moved to its parent's list, because subtasks live there", label);

    const status = toStatus(t.status, choices.statuses);
    if (status.guessed) note(`Status "${t.status.status}" isn't in the mapping, so it became "${status.status}"`, label);
    const finished = status.status === "done" || Boolean(t.archived);
    if (t.archived && status.status !== "done") note("Archived in ClickUp while still open, so it became done", label);
    const statusNote = t.archived && status.status !== "done" ? t.status.status : status.note;

    const title = oneLine(t.name);
    const tail = details(t, home, top, statusNote);
    let notes = [title.length > 500 && `**${unlinkNumbers(title)}**`, toNotes(t)].filter(Boolean).join("\n\n");
    const room = MAX_NOTES - tail.length - 100;
    if (notes.length > room) {
      // Cutting can turn what was code into plain text, so the numbers in it are looked at again.
      const cut = (at: number) => `${unlinkNumbers(closeFence(notes.slice(0, at).toWellFormed()))}\n\n(Cut off here. The rest is in the ClickUp backup.)`;
      let at = Math.max(room, 0);
      while (at && cut(at).length > room + 100) at = Math.floor(at * 0.9);
      notes = cut(at);
      note("Notes longer than Orchestra takes, so cut off", label);
    }
    const row: ImportTask = {
      id,
      source_id: t.id,
      number,
      list_id: parentRow?.list_id ?? listIds.get(home)!,
      parent_id: parentRow?.id ?? null,
      title: title.slice(0, 500).toWellFormed().trim() || "Untitled",
      notes_md: `${notes}${notes && "\n\n---\n\n"}${tail}`,
      status: finished ? "done" : status.status,
      priority: toPriority(t.priority),
      due_date: t.due_date ? toDue(t.due_date).date : null,
      completed_at: finished ? new Date(t.date_closed ?? t.date_done ?? t.date_updated ?? t.date_created) : null,
    };

    if (!old) {
      plan.tasks.create.push({
        ...row,
        refs: parseRefs(row.notes_md),
        position: places.get(t.id) ?? 0,
        by: by(t.creator),
        created_at: new Date(t.date_created),
        updated_at: new Date(t.date_updated ?? t.date_created),
      });
      final.set(t.id, { ...row, deleted: false });
      count("create");
    } else if (sameTask(old, row) && old.creator === by(t.creator)) {
      final.set(t.id, old);
      count("same");
    } else if (old.edited || (row.parent_id && (old.has_own_subtasks || keepsSubtasks.has(old.id)))) {
      final.set(t.id, old);
      note(old.edited ? "Changed in Orchestra since the last import, so left alone" : "Became a subtask in ClickUp but has subtasks that stay in Orchestra, so left alone", `#${old.number} ${oneLine(old.title)}`);
      count("kept");
    } else {
      plan.tasks.update.push({ task: row, by: by(t.creator), refs: parseRefs(row.notes_md) });
      final.set(t.id, { ...row, deleted: false });
      count("update");
    }
  }

  // Comments. A reply becomes a comment that starts by saying what it answers, because comments here have no threads.
  const oldComments = new Map(now.comments.map((c) => [c.source_id, c.body_hash]));
  const added = new Map<string, number>();
  const seen = new Set<string>();
  const addComment = (t: ClickUpTask, home: string, c: ClickUpComment, answers?: ClickUpComment) => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    const body = textOf(c);
    if (!body) return note("Comments with no text in them, so left out", `${c.id} on ${t.id}`);
    const write = (named: boolean) =>
      toComments(
        [
          named && `**${unlinkNumbers(nameOf(c.user))}** wrote:`,
          answers && `> Reply to ${unlinkNumbers(nameOf(answers.user))}: ${unlinkNumbers(shorten(oneLine(answers.comment_text || textOf(answers))))}`,
          body,
        ]
          .filter(Boolean)
          .join("\n\n"),
      );
    const parts = write(isOther(c.user));
    if (parts.length > 1) note("Comments longer than Orchestra takes, so split up", `${c.id} on ${t.id}`);
    const idOf = (i: number) => (i ? `${c.id}:${i + 1}` : c.id);
    // Comments can't be edited here, so there would be no history of a change. A part that is missing is one that an
    // import that broke off didn't get to, unless the parts that are here have changed.
    const isSame = (parts: string[]) => !oldComments.has(idOf(parts.length)) && parts.every((p, i) => (oldComments.get(idOf(i)) ?? md5(p)) === md5(p));
    if (oldComments.has(c.id) && !isSame(parts)) {
      const moved = isSame(write(!isOther(c.user)));
      note(moved ? "Comments whose author changed in the choices file, so they stay under the old one" : "Comments edited in ClickUp since the last import, so the first version stays", `${c.id} on ${t.id}`);
      return;
    }
    parts.forEach((part, i) => {
      if (oldComments.has(idOf(i))) return;
      plan.comments.push({ id: randomUUID(), source_id: idOf(i), task_id: ids.get(t.id)!.id, by: by(c.user), body_md: part, created_at: new Date(c.date + i), refs: parseRefs(part) });
      added.set(home, (added.get(home) ?? 0) + 1);
    });
  };
  for (const { t, home } of inOrder) {
    if (final.get(t.id)?.deleted ?? true) continue;
    for (const c of t.comments) {
      addComment(t, home, c);
      for (const r of c.replies) addComment(t, home, r, c);
    }
  }
  plan.comments.sort((a, b) => a.created_at.getTime() - b.created_at.getTime());

  for (const l of backup.lists) {
    const does = choices.lists[l.id]?.do ?? "no decision";
    plan.perList.push({ name: oneLine(l.name), does, tasks: counts.get(l.id) ?? { create: 0, update: 0, same: 0, kept: 0 }, comments: added.get(l.id) ?? 0 });
  }
  return plan;
}

const textOf = (c: ClickUpComment) => unlinkNumbers(clean(toMarkdown(c.comment).trim() || c.comment_text || "").trim());
const shorten = (s: string) => (s.length > 120 ? `${s.slice(0, 117).toWellFormed().trim()}...` : s);

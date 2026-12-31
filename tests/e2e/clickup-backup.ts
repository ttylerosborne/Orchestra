// An invented ClickUp backup, in the format the private backup repo writes. Nothing in it is real.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SAM = { id: 101, username: "Sam Rivera" };
export const HELPER = { id: 102, username: "Helper Bot" };
export const NEIGHBOR = { id: 103, username: "Pat Neighbor" };

export type FakeTask = Record<string, unknown> & { id: string; name: string; comments: Record<string, unknown>[] };
type FakeList = { id: string; name: string; archived?: boolean; tasks: FakeTask[] };
export type FakeBackup = FakeList[];

export const at = (iso: string) => String(Date.parse(iso));
const STATUS = {
  open: { status: "not started", type: "open" },
  working: { status: "working", type: "custom" },
  ask: { status: "needs tyler", type: "custom" },
  closed: { status: "Closed", type: "closed" },
  cancelled: { status: "cancelled", type: "done" },
};

export function fakeTask(list: string, id: string, name: string, more: Record<string, unknown> = {}): FakeTask {
  return {
    id,
    name,
    markdown_description: "",
    status: STATUS.open,
    orderindex: "1.00000000000000000000000000000000",
    date_created: at("2025-03-01T15:00:00Z"),
    date_updated: at("2025-03-02T15:00:00Z"),
    date_closed: null,
    date_done: null,
    due_date: null,
    start_date: null,
    time_estimate: null,
    archived: false,
    creator: { ...SAM, email: "sam@example.com" },
    assignees: [],
    tags: [],
    parent: null,
    priority: null,
    list: { id: list, name: "whatever" },
    locations: [],
    url: `https://app.clickup.com/t/${id}`,
    checklists: [],
    custom_fields: [],
    dependencies: [],
    linked_tasks: [],
    attachments: [],
    saved_files: [],
    comments: [],
    ...more,
  };
}

export const fakeComment = (id: string, date: string, user: object | null, text: string, more: Record<string, unknown> = {}) => ({
  id,
  date: at(date),
  user,
  comment_text: text,
  comment: [{ text }],
  reply_count: 0,
  replies: [],
  ...more,
});

/** Three lists: one to bring in, one to archive and one to skip. */
export function gardenBackup(): FakeBackup {
  const owner = { id: "f1", name: "Agent/Owner", type: "drop_down", type_config: { options: [{ id: "o1", name: "Helper", orderindex: 0 }] }, value: 0 };
  return [
    {
      id: "900",
      name: "🌿 Garden",
      tasks: [
        fakeTask("900", "g1", "Build a raised bed", {
          markdown_description: "See issue #1 in the seed catalog.\n\n- cedar boards",
          status: STATUS.working,
          priority: { id: "2", priority: "high" },
          due_date: at("2025-06-05T08:00:00Z"), // 4 in the morning in New York, so no time was set
          orderindex: "5.0",
          tags: [{ name: "weekend" }],
          assignees: [SAM, HELPER],
          custom_fields: [owner, { id: "f2", name: "Cost", type: "currency", type_config: {} }],
          checklists: [{ name: "Buy", items: [{ name: "Screws", resolved: true, children: [] }, { name: "Soil", resolved: false, children: [] }] }],
          dependencies: [{ task_id: "g1", depends_on: "g5", type: 1 }],
          comments: [
            fakeComment("c2", "2025-03-04T10:00:00Z", HELPER, "Done: priced the boards\nTwo shops", {
              comment: [{ text: "Done:", attributes: { bold: true } }, { text: " priced the boards" }, { text: "\n", attributes: { list: { list: "bullet" } } }, { text: "Two shops" }],
              reply_count: 1,
              replies: [fakeComment("r1", "2025-03-05T10:00:00Z", SAM, "Go with the cheap one")],
            }),
            fakeComment("c1", "2025-03-03T10:00:00Z", NEIGHBOR, "I have spare soil"),
          ],
        }),
        fakeTask("900", "g2", "Cut the boards", { parent: "g1", date_created: at("2025-03-02T15:00:00Z") }),
        fakeTask("900", "g3", "Sand the edges", { parent: "g2", date_created: at("2025-03-03T15:00:00Z"), creator: HELPER }),
        fakeTask("900", "g4", "Measure twice", { parent: "g3", date_created: at("2025-03-04T15:00:00Z"), status: STATUS.ask, comments: [fakeComment("c3", "2025-03-06T10:00:00Z", HELPER, "120 by 60")] }),
        fakeTask("900", "g5", "Pick a spot", {
          date_created: at("2025-02-01T15:00:00Z"),
          status: STATUS.closed,
          date_closed: at("2025-02-10T12:00:00Z"),
          date_done: at("2025-02-10T12:00:00Z"),
          orderindex: "2.0",
        }),
        fakeTask("900", "g6", "Dig a pond", { date_created: at("2025-02-05T15:00:00Z"), status: STATUS.cancelled, date_done: at("2025-02-20T12:00:00Z"), creator: NEIGHBOR }),
      ],
    },
    { id: "901", name: "Old plans", archived: true, tasks: [fakeTask("901", "p1", "Greenhouse", { date_created: at("2024-01-01T15:00:00Z") })] },
    { id: "902", name: "Not coming", tasks: [fakeTask("902", "x1", "Leave me behind"), fakeTask("900", "x2", "Lost its parent", { parent: "x1", list: { id: "902" } })] },
  ];
}

export const gardenChoices = {
  lists: { "900": { do: "import", name: "Garden" }, "901": { do: "archive" }, "902": { do: "skip" } },
  people: { "101": "me", "102": { handle: "helper", name: "Helper" }, "103": "other" },
};

/** Writes the folder the way scripts/export.py and scripts/scrub.py do. */
export function writeBackup(dir: string, lists: FakeBackup) {
  rmSync(dir, { recursive: true, force: true });
  const save = (file: string, json: unknown) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), `${JSON.stringify(json, null, 2)}\n`);
  };
  const replies = (t: FakeTask) => t.comments.reduce((n, c) => n + (c.replies as unknown[]).length, 0);
  for (const { tasks, ...list } of lists) {
    const folder = `tasks/${list.id}-${list.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
    save(`${folder}/_list.json`, { archived: false, ...list, fields: [] });
    for (const t of tasks) save(`${folder}/${t.id}.json`, t);
  }
  save("manifest.json", {
    workspace_id: "1",
    lists: lists.map((l) => ({
      id: l.id,
      name: l.name,
      space_id: "10",
      folder: null,
      tasks: l.tasks.length,
      subtasks: l.tasks.filter((t) => t.parent).length,
      comments: l.tasks.reduce((n, t) => n + t.comments.length, 0),
      replies: l.tasks.reduce((n, t) => n + replies(t), 0),
      files: 0,
      files_in_clickup: 0,
    })),
    excluded_lists: [],
    docs: [],
    chat: [],
    failures: [],
  });
}

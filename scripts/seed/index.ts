// Fills a local database with the demo workspace in data.ts. Run it with `npm run seed`.
// Everything is written through the data layer, in the order it "happened", so links, history and unread
// replies come out as they would in real use. The last step moves the times into the past.
import type postgres from "postgres";
import { todayInOwnerTz } from "../../src/lib/dates";
import { db, tx, type Via } from "../../src/lib/db";
import * as repo from "../../src/lib/repo";
import { AGENTS, AGENTS_JOINED, DOCS, LISTS, MESSAGES, REQUESTS, TASKS, type When, type Who } from "./data";
import { fillIn, isLocalHost, reasonNotToSeed, toDate } from "./plan";

type Step = { at: Date; run: () => Promise<unknown> };
type Ran = { began: string; ended: string; at: string };

/** Entries remembered by their key in data.ts, for what comes later. */
class Made<T> {
  private items = new Map<string, T>();
  constructor(private what: string) {}
  set(key: string, item: T) {
    if (this.items.has(key)) throw new Error(`Two ${this.what}s have the key "${key}"`);
    this.items.set(key, item);
  }
  get(key: string): T {
    const item = this.items.get(key);
    if (!item) throw new Error(`The ${this.what} "${key}" is used before it exists. Check the times in data.ts`);
    return item;
  }
}

async function clock(): Promise<string> {
  const [row] = await db()<{ at: string }[]>`select clock_timestamp()::text as at`;
  return row.at;
}

/** Says whether the database is empty. Stops if it can't be seeded, or isn't empty and force is off. */
async function checkDatabase(force: boolean): Promise<boolean> {
  // The driver reads some odd addresses differently from the check in plan.ts, and its answer is where the data would go.
  if (!db().options.host.every(isLocalHost)) throw new Error("The demo data only goes into a database on this computer.");
  // First, while this script has a single connection of its own.
  const [{ ready, others }] = await db()<{ ready: boolean; others: number }[]>`
    select to_regclass('public.requests') is not null as ready,
      (select count(*)::int from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend') as others`;
  if (!ready) throw new Error("This database has no Orchestra tables yet. Run npm run migrate first.");
  const [has] = await db()<{ tasks: number; docs: number; messages: number; lists: number }[]>`
    select (select count(*)::int from tasks) as tasks, 
      -- Not the guide for agents, which the app writes by itself.
      (select count(*)::int from docs where id::text not in (select value from server_settings where name = 'agent_guide_doc')) as docs,
      (select count(*)::int from messages) as messages, (select count(*)::int from lists) as lists`;
  if ((await repo.listPushDevices()).length) {
    throw new Error("A device gets notifications from this database, and the demo messages would set them off. Turn it off in Settings first.");
  }
  if (!Object.values(has).some(Boolean)) return true;
  if (!force) {
    const what = Object.entries(has).map(([name, n]) => `${n} ${name}`).join(", ");
    throw new Error(`This database is already in use (${what}). To add the demo data next to that, run npm run seed -- --force`);
  }
  // Whatever anyone else saves while this runs would be moved into the past along with the demo data.
  if (others) throw new Error("Something else is connected to this database. Stop npm run dev and close other database tools, then try again.");
  return false;
}

/** Makes the two agents, or uses the ones that are there. Returns the keys of new ones. */
async function prepareAgents(who: Map<Who, { actor: repo.Actor; via: Via }>): Promise<string[]> {
  const existing = await repo.listAgents();
  const found = AGENTS.map((a) => existing.find((e) => e.handle === a.handle));
  const awake = found.find((a) => a && (a.trigger_mode !== "manual" || !a.active));
  if (awake) throw new Error(`@${awake.handle} is a working agent here, and the demo messages would trigger it. Set it to manual in Settings first.`);
  // Running into an agent's limits later would leave the demo data half done.
  for (const a of found) {
    if (!a) continue;
    const { rows: open } = await repo.listRequests({ askedBy: a.id, statuses: ["open"], limit: repo.MAX_OPEN_REQUESTS });
    if (open.length + REQUESTS.filter((r) => r.by === a.handle).length > repo.MAX_OPEN_REQUESTS) {
      throw new Error(`@${a.handle} already has ${open.length} open questions, and the demo data would go over the limit. Answer some first.`);
    }
    const [{ posted }] = await db()<{ posted: number }[]>`
      select count(*)::int as posted from messages where author_id = ${a.id} and created_at > now() - interval '1 hour'`;
    if (posted + MESSAGES.filter((m) => m.by === a.handle).length > a.posts_per_hour) {
      throw new Error(`The demo messages would take @${a.handle} over its limit of ${a.posts_per_hour} an hour. Raise it in Settings first.`);
    }
  }
  const keys: string[] = [];
  for (const [i, a] of AGENTS.entries()) {
    let actor: repo.Actor | undefined = found[i];
    if (!actor) {
      const made = await repo.createAgent(who.get("me")!.actor, a.handle, a.name);
      actor = made.agent;
      keys.push(`  @${a.handle}  ${made.key}`);
    }
    who.set(a.handle, { actor, via: a.via });
  }
  return keys;
}

/** Agents save docs by title, which fails when two docs share one. */
async function freeTitle(title: string): Promise<string> {
  for (let n = 1, tried = title; ; n++) {
    if (!(await repo.listDocs({ title: tried, limit: 1 })).length) return tried;
    tried = `${title} (demo${n > 1 ? ` ${n}` : ""})`;
  }
}

function planSteps(who: Map<Who, { actor: repo.Actor; via: Via }>): Step[] {
  const today = todayInOwnerTz();
  const now = new Date();
  const lists = new Made<string>("list");
  const tasks = new Made<repo.Task>("task");
  const docs = new Made<repo.Doc>("doc");
  const messages = new Made<string>("message");
  const owner = who.get("me")!.actor;

  const text = (s: string) => fillIn(s, owner.handle, (type, key) => (type === "doc" ? docs : tasks).get(key).number);
  const due = (days: number | null | undefined) => (typeof days === "number" ? repo.shiftDate(today, days) : days);
  const steps: Step[] = [];
  const add = (when: When, by: Who, run: (actor: repo.Actor, via: Via) => Promise<unknown>) => {
    const { actor, via } = who.get(by)!;
    steps.push({ at: toDate(when, now), run: () => run(actor, via) });
  };

  for (const l of LISTS) {
    add(l.at, "me", async (actor, via) => lists.set(l.key, (await repo.createList(actor, { name: l.name, color: l.color }, via)).id));
    if (l.archivedAt) add(l.archivedAt, "me", (actor, via) => repo.updateList(actor, lists.get(l.key), { archived: true }, via));
  }
  for (const t of TASKS) {
    add(t.at, t.by ?? "me", async (actor, via) => {
      const input = {
        list_id: t.list && lists.get(t.list),
        parent_id: t.under && tasks.get(t.under).id,
        title: t.title,
        notes_md: text(t.notes ?? ""),
        priority: t.priority,
        due_date: due(t.due),
      };
      tasks.set(t.key, await repo.createTask(actor, input, via));
    });
    for (const [at, by, what] of t.log ?? []) {
      add(at, by, (actor, via) => {
        const { id } = tasks.get(t.key);
        if (what === "CLAIM") return repo.claimTask(actor, id, via);
        if (what === "DELETE") return repo.deleteTask(actor, id, via);
        if (typeof what === "string") return repo.addComment(actor, id, text(what), via);
        const { due: days, notes, ...patch } = what;
        return repo.updateTask(
          actor,
          id,
          { ...patch, ...(notes !== undefined && { notes_md: text(notes) }), ...(days !== undefined && { due_date: due(days) }) },
          via,
        );
      });
    }
  }
  for (const d of DOCS) {
    add(d.at, d.by ?? "me", async (actor, via) => {
      docs.set(d.key, await repo.createDoc(actor, { title: await freeTitle(d.title), body_md: text(d.body), list_id: d.list && lists.get(d.list) }, via));
    });
    for (const [at, by, body] of d.edits ?? []) add(at, by, (actor, via) => repo.updateDoc(actor, docs.get(d.key).id, { body_md: text(body) }, via));
  }
  for (const m of MESSAGES) {
    add(m.at, m.by ?? "me", async (actor, via) => {
      const sent = await repo.postMessage(actor, { body_md: text(m.body), reply_to_id: m.replyTo && messages.get(m.replyTo) }, via);
      messages.set(m.key, sent.id);
    });
    if (m.readAt) add(m.readAt, "me", () => repo.markRepliesRead([messages.get(m.key)]));
  }
  for (const r of REQUESTS) {
    let id: string;
    add(r.at, r.by, async (actor, via) => {
      const about = "task" in r.about
        ? { about_type: "task" as const, about_id: tasks.get(r.about.task).id }
        : { about_type: "doc" as const, about_id: docs.get(r.about.doc).id };
      id = (await repo.createRequest(actor, { kind: r.kind, question: r.question, choices: r.choices, ...about }, via)).id;
    });
    if (r.answer) {
      const [at, answer] = r.answer;
      add(at, "me", (actor) => repo.answerRequest(actor, id, answer));
    }
  }
  return steps.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Gives everything a step wrote the time that step stands for. */
async function moveIntoThePast(ran: Ran[]) {
  const columns = await db()<{ table: string; columns: string[] }[]>`
    select c.table_name as table, array_agg(c.column_name::text) as columns
    from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.data_type = 'timestamp with time zone'
      and c.table_name not in ('schema_migrations', 'login_attempts')
    group by 1`;
  await tx("system", async (sql: postgres.TransactionSql) => {
    await sql`create temp table seed_times (began timestamptz, ended timestamptz, at timestamptz) on commit drop`;
    await sql`insert into seed_times ${sql(ran.map((r) => ({ began: r.began, ended: r.ended, at: r.at })))}`;
    for (const { table, columns: names } of columns) {
      // Without this, the triggers would set updated_at to now and add a history entry for every row.
      await sql`alter table ${sql(table)} disable trigger user`;
      for (const name of names) {
        await sql`update ${sql(table)} t set ${sql(name)} = s.at from seed_times s where t.${sql(name)} between s.began and s.ended`;
      }
      await sql`alter table ${sql(table)} enable trigger user`;
    }
  });
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.find((a) => a !== "--force");
  if (unknown) throw new Error(`Unknown option ${unknown}. The only one is --force`);
  const no = reasonNotToSeed(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  if (no) throw new Error(no);
  const wasEmpty = await checkDatabase(args.includes("--force"));

  const who = new Map<Who, { actor: repo.Actor; via: Via }>([["me", { actor: await repo.getOwner(), via: "web" }]]);
  const joined = await clock();
  const keys = await prepareAgents(who);
  const ran: Ran[] = [{ began: joined, ended: await clock(), at: toDate(AGENTS_JOINED).toISOString() }];
  try {
    for (const step of planSteps(who)) {
      const began = await clock();
      await step.run();
      ran.push({ began, ended: await clock(), at: step.at.toISOString() });
    }
    await moveIntoThePast(ran);
  } catch (e) {
    const next = wasEmpty
      ? "It was empty before, so drop it and make it again before the next try."
      : "What was there before has not been changed.";
    throw new Error(`${e instanceof Error ? e.message : e}\nseed: stopped halfway, so part of the demo data is in this database. ${next}`);
  }

  console.log(`seed: added ${LISTS.length} lists, ${TASKS.length} tasks, ${DOCS.length} docs, ${MESSAGES.length} messages and ${REQUESTS.length} questions`);
  if (keys.length) console.log(`seed: agent keys, for this database only and shown once\n${keys.join("\n")}`);
}

main()
  .catch((e: unknown) => {
    console.error(`seed: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(() => globalThis.__orchestraSql?.end());

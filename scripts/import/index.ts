// Brings the ClickUp backup into Orchestra: lists, tasks, subtasks and comments. Run it with `npm run import:clickup`.
// Without --write it only says what it would do. Safe to run again: it updates what it made before and adds what is new,
// and leaves alone whatever was changed in Orchestra in the meantime. docs/import/mapping.md explains how to use it.
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { db } from "../../src/lib/db";
import * as repo from "../../src/lib/repo";
import { isLocalHost } from "../seed/plan";
import { readBackup } from "./backup";
import { choicesSchema, OTHER, planImport, SOURCE, type Choices, type Plan } from "./plan";

const USAGE = "Use: npm run import:clickup -- <data folder of the backup> --choices <file> [--write] [--live] [--all] [--incomplete]";
const AT_ONCE = 200;
const SHOWN = 10;

async function readChoices(file: string): Promise<Choices> {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    throw new Error(`The choices file can't be read: ${e instanceof Error ? e.message : e}`);
  }
  const result = choicesSchema.safeParse(json);
  if (!result.success) throw new Error(`The choices file has a mistake at ${result.error.issues[0].path.join(".")}: ${result.error.issues[0].message}`);
  return result.data;
}

const chunks = <T>(items: T[]): T[][] => Array.from({ length: Math.ceil(items.length / AT_ONCE) }, (_, i) => items.slice(i * AT_ONCE, (i + 1) * AT_ONCE));

function report(plan: Plan, all: boolean) {
  const rows = plan.perList.map((l) => [l.name, l.does, ...[l.tasks.create, l.tasks.update, l.tasks.same, l.tasks.kept, l.comments].map(String)]);
  const sum = (i: number) => String(rows.reduce((n, r) => n + Number(r[i]), 0));
  const table = [["List", "Choice", "New", "Update", "Same", "Left alone", "Comments"], ...rows, ["Total", "", sum(2), sum(3), sum(4), sum(5), sum(6)]];
  const widths = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
  console.log(table.map((r) => r.map((c, i) => (i < 2 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ").trimEnd()).join("\n"));
  console.log(`\nLists: ${plan.lists.create.length} new, ${plan.lists.update.length} updated`);
  if (plan.people.length) console.log(`New authors, without a key: ${plan.people.map((p) => `@${p.handle}`).join(", ")}`);
  for (const [what, which] of plan.notes) {
    const shown = all ? which : which.slice(0, SHOWN);
    console.log(`\n${what} (${which.length}):\n  ${shown.join("\n  ")}${shown.length < which.length ? `\n  and ${which.length - shown.length} more, shown with --all` : ""}`);
  }
}

/** Gives back what was left alone after all, because someone changed it while this ran. */
async function write(plan: Plan): Promise<string[]> {
  const skipped: string[] = [];
  const owner = await repo.getOwner();
  const { actors } = await repo.readImported(SOURCE);
  const people = new Map<string, string>([["me", owner.id], ...actors.map((a) => [a.handle, a.id] as const)]);
  for (const p of plan.people) people.set(p.handle, await repo.addImportActor(p.handle, p.name, p.handle !== OTHER.handle));
  const id = (handle: string) => {
    const found = people.get(handle);
    if (!found) throw new Error(`@${handle} is missing`);
    return found;
  };

  await repo.insertImportLists(owner, SOURCE, plan.lists.create);
  for (const l of plan.lists.update) if (!(await repo.updateImportList(owner, l))) skipped.push(l.name);
  const update = async ({ task, by, refs }: Plan["tasks"]["update"][number]) => {
    if (!(await repo.updateImportTask(owner, { ...task, created_by: id(by) }, refs))) skipped.push(`#${task.number}`);
  };
  // In this order the one level of subtasks is never broken on the way: first what moves up, then what is new, then what moves down.
  for (const u of plan.tasks.update) if (!u.task.parent_id) await update(u);
  const tasks = plan.tasks.create.map(({ by, ...t }) => ({ ...t, created_by: id(by) }));
  for (const some of [...chunks(tasks.filter((t) => !t.parent_id)), ...chunks(tasks.filter((t) => t.parent_id))]) await repo.insertImportTasks(owner, SOURCE, some);
  for (const u of plan.tasks.update) if (u.task.parent_id) await update(u);
  for (const some of chunks(plan.comments.map(({ by, ...c }) => ({ ...c, author_id: id(by) })))) await repo.insertImportComments(SOURCE, some);
  return skipped;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { choices: { type: "string" }, write: { type: "boolean" }, live: { type: "boolean" }, all: { type: "boolean" }, incomplete: { type: "boolean" } },
  });
  if (positionals.length !== 1 || !values.choices) throw new Error(USAGE);
  const choices = await readChoices(values.choices);
  const backup = await readBackup(positionals[0]);

  const local = db().options.host.every(isLocalHost);
  if (values.write && !local && !values.live) throw new Error("This database is not on this computer. To really import into it, add --live as well.");

  let now = await repo.readImported(SOURCE);
  const look = (reserve: number[] = []) => planImport(backup, choices, now, reserve, values.incomplete);
  let plan = look();
  report(plan, Boolean(values.all));
  if (plan.blockers.length) throw new Error(`Can't import yet:\n  ${plan.blockers.join("\n  ")}`);
  if (!values.write) return console.log("\nThis was a dry run. Nothing was written. Add --write to import.");

  // On an empty database this makes Tyler's own row, and the plan has to know his handle.
  await repo.getOwner();
  now = await repo.readImported(SOURCE);
  plan = look();
  // The first look counted the new tasks. The second one has their numbers, which notes need to link to them.
  if (plan.tasks.create.length) plan = look(await repo.reserveTaskNumbers(plan.tasks.create.length));
  const skipped = await write(plan);
  if (skipped.length) console.log(`\nChanged in Orchestra while this ran, so left alone (${skipped.length}): ${skipped.join(", ")}`);

  now = await repo.readImported(SOURCE);
  const after = look();
  const left = after.lists.create.length + after.lists.update.length + after.tasks.create.length + after.tasks.update.length + after.comments.length;
  if (left) throw new Error(`The import ran, but a second look still finds ${left} things to do. Run it again without --write to see them.`);
  const updated = plan.tasks.update.length - skipped.filter((s) => plan.tasks.update.some((u) => s === `#${u.task.number}`)).length;
  console.log(`\nImported: ${plan.tasks.create.length} new tasks, ${updated} updated, ${plan.comments.length} comments. A second look finds nothing left to do.`);
}

main()
  .catch((e: unknown) => {
    console.error(`import: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(() => globalThis.__orchestraSql?.end());

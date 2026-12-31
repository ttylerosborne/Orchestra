// Runs the real import script against a database of its own, with an invented backup.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { at, fakeComment, fakeTask, gardenBackup, gardenChoices, writeBackup, type FakeBackup } from "./clickup-backup";

const url = new URL(TEST_DB);
const name = `${url.pathname.slice(1)}_import`;
url.pathname = `/${name}`;
const IMPORT_DB = url.href;
const dir = mkdtempSync(path.join(tmpdir(), "clickup-import-"));
const data = path.join(dir, "data");
const choicesFile = path.join(dir, "choices.json");

const envFor = (database: string) => ({ ...process.env, DATABASE_URL: database, DATABASE_URL_UNPOOLED: "", POSTGRES_URL_NON_POOLING: "", OWNER_NAME: "Sam", OWNER_TZ: "America/New_York" });
function run(script: string[], database = IMPORT_DB) {
  const { status, stdout, stderr } = spawnSync("node", script, { encoding: "utf8", env: envFor(database) });
  return { status, output: stdout + stderr };
}
function importBackup(backup: FakeBackup, args: string[] = [], choices: object = gardenChoices) {
  writeBackup(data, backup);
  writeFileSync(choicesFile, JSON.stringify(choices));
  return run(["--import", "tsx", "scripts/import/index.ts", data, "--choices", choicesFile, ...args]);
}

test.describe.configure({ mode: "serial" });

let sql: postgres.Sql;
test.beforeAll(async () => {
  const admin = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  await admin`drop database if exists ${admin(name)}`;
  await admin`create database ${admin(name)}`;
  await admin.end();
  expect(run(["scripts/migrate.mjs"]).status).toBe(0);
  sql = postgres(IMPORT_DB, { max: 1, onnotice: () => {} });
});
test.afterAll(async () => {
  await sql.end();
  rmSync(dir, { recursive: true, force: true });
});

const task = async (sourceId: string) => {
  const [row] = await sql`
    select t.*, t.number::int as number, t.due_date::text as due, l.name as list, p.source_id as parent, a.handle as creator
    from tasks t join lists l on l.id = t.list_id left join tasks p on p.id = t.parent_id join actors a on a.id = t.created_by
    where t.source = 'clickup' and t.source_id = ${sourceId}`;
  return row;
};
const comments = (sourceId: string) => sql`
  select c.source_id, c.body_md, c.created_at, a.handle from comments c join tasks t on t.id = c.task_id join actors a on a.id = c.author_id
  where t.source_id = ${sourceId} order by c.created_at`;
/** Every row and every history entry, to show that nothing at all was written. */
const everything = async () => {
  const [row] = await sql`
    select (select json_agg(t order by id) from tasks t)::text as tasks, (select json_agg(l order by id) from lists l)::text as lists,
      (select json_agg(c order by id) from comments c)::text as comments, (select json_agg(a order by id) from actors a)::text as actors,
      (select count(*)::int from activity_log) as history, (select last_value::int from task_number_seq) as numbers`;
  return row;
};

test("a dry run says what would happen and writes nothing", async () => {
  const before = await everything();
  const { status, output } = importBackup(gardenBackup());
  expect(output).toMatch(/Garden +import +6 +0 +0 +0 +4/);
  expect(output).toMatch(/Old plans +archive +1 +0 +0 +0 +0/);
  expect(output).toMatch(/Not coming +skip +0 +0 +0 +0 +0/);
  expect(output).toContain("Deeper than one level, so moved up. The notes say where it was (2)");
  expect(output).toContain("Nothing was written");
  expect(status).toBe(0);
  expect(await everything()).toEqual(before);
});

test("imports lists, tasks and subtasks", async () => {
  // Sam's own handle works as well as "me", even before the owner has a row.
  const { status, output } = importBackup(gardenBackup(), ["--write"], { ...gardenChoices, people: { ...gardenChoices.people, "101": { handle: "sam", name: "Sam" } } });
  expect(output).toContain("Imported: 7 new tasks, 0 updated, 4 comments. A second look finds nothing left to do.");
  expect(status).toBe(0);

  const lists = await sql`select name, archived, source_id from lists order by position`;
  expect([...lists]).toEqual([
    { name: "Garden", archived: false, source_id: "900" },
    { name: "Old plans", archived: true, source_id: "901" },
  ]);
  expect(await task("g1")).toMatchObject({ title: "Build a raised bed", status: "doing", priority: "high", due: "2025-06-05", list: "Garden", parent: null, creator: "sam" });
  expect(await task("g2")).toMatchObject({ parent: "g1", status: "todo" });
  expect(await task("g4")).toMatchObject({ status: "waiting" });
  expect(await task("x1")).toBeUndefined();
});

test("subtasks deeper than one level move up and keep their path in the notes", async () => {
  expect(await task("g3")).toMatchObject({ parent: "g1", creator: "helper" });
  expect(await task("g4")).toMatchObject({ parent: "g1" });
  expect((await task("g4")).notes_md).toContain("- Was under: Cut the boards > Sand the edges");
});

test("keeps the original dates", async () => {
  const done = await task("g5");
  expect(done.status).toBe("done");
  expect(done.created_at.toISOString()).toBe("2025-02-01T15:00:00.000Z");
  expect(done.completed_at.toISOString()).toBe("2025-02-10T12:00:00.000Z");
  const cancelled = await task("g6");
  expect(cancelled).toMatchObject({ status: "done", creator: "clickup" });
  expect(cancelled.completed_at.toISOString()).toBe("2025-02-20T12:00:00.000Z");
  expect(cancelled.notes_md).toContain("- Status: cancelled\n- Created by: Pat Neighbor");
});

test("what has no place of its own goes under the notes, and only real links link", async () => {
  const [bed, spot] = [await task("g1"), await task("g5")];
  expect(bed.notes_md).toBe(
    [
      "See issue #\u20601 in the seed catalog.\n\n- cedar boards\n\n**Buy**\n\n- [x] Screws\n- [ ] Soil\n\n---\n\n**From ClickUp**\n",
      "- Assigned to: Sam Rivera, Helper Bot",
      "- Tags: weekend",
      `- Waits for: #${spot.number}`,
      "- Agent/Owner: Helper",
      "- [Open in ClickUp](https://app.clickup.com/t/g1)",
    ].join("\n"),
  );
  const links = await sql`select to_type, to_ref from links where from_id = ${bed.id}`;
  expect([...links]).toEqual([{ to_type: "task", to_ref: String(spot.number) }]);
});

test("comments keep their author and date, and replies say what they answer", async () => {
  const rows = await comments("g1");
  expect(rows.map((c) => [c.source_id, c.handle, c.created_at.toISOString().slice(0, 10), c.body_md])).toEqual([
    ["c1", "clickup", "2025-03-03", "**Pat Neighbor** wrote:\n\nI have spare soil"],
    ["c2", "helper", "2025-03-04", "- **Done:** priced the boards\n\nTwo shops"],
    ["r1", "sam", "2025-03-05", "> Reply to Helper Bot: Done: priced the boards Two shops\n\nGo with the cheap one"],
  ]);
  expect((await comments("g4")).map((c) => c.body_md)).toEqual(["120 by 60"]);
});

test("history says the import wrote it, and the new authors have no key", async () => {
  const via = await sql`select distinct via, action from activity_log`;
  expect([...via]).toEqual([{ via: "system", action: "created" }]);
  const [{ n }] = await sql`select count(*)::int as n from activity_log`;
  expect(n).toBe(2 + 7 + 4);
  const actors = await sql`select handle, active, (select count(*)::int from api_keys k where k.actor_id = a.id) as keys from actors a where kind = 'agent' order by 1`;
  expect([...actors]).toEqual([
    { handle: "clickup", active: false, keys: 0 },
    { handle: "helper", active: true, keys: 0 },
  ]);
});

test("a second run changes nothing", async () => {
  const before = await everything();
  const { status, output } = importBackup(gardenBackup(), ["--write"]);
  expect(output).toContain("Imported: 0 new tasks, 0 updated, 0 comments");
  expect(status).toBe(0);
  expect(await everything()).toEqual(before);
});

test("a newer backup updates what changed, adds what is new, and leaves alone what was changed or deleted here", async () => {
  // In Orchestra: one task renamed, one deleted.
  await sql.begin(async (t) => {
    await t`select set_config('orchestra.via', 'web', true)`;
    await t`update tasks set title = 'Cut the boards (at the shop)' where source_id = 'g2'`;
    await t`update tasks set deleted_at = now() where source_id = 'g6'`;
  });
  // In ClickUp: those two changed as well, one was finished, one moved up a level, and one is new.
  const next = gardenBackup();
  const garden = next[0].tasks;
  const find = (id: string) => garden.find((t) => t.id === id)!;
  find("g2").name = "Cut all the boards";
  find("g6").name = "Dig a big pond";
  Object.assign(find("g1"), { status: { status: "Closed", type: "closed" }, date_closed: at("2025-07-01T12:00:00Z") });
  find("g3").parent = null;
  find("g1").comments.push(fakeComment("c9", "2025-07-01T11:00:00Z", { id: 102, username: "Helper Bot" }, "Closed: it holds water"));
  (find("g1").comments[1] as { comment: object[] }).comment = [{ text: "I have no soil after all" }];
  garden.push(fakeTask("900", "g7", "Plant beans", { parent: "g3", date_created: at("2025-07-02T15:00:00Z") }));

  const { status, output } = importBackup(next, ["--write"]);
  // g1 is done, g3 is a normal task, and g4 follows it.
  expect(output).toContain("Imported: 1 new tasks, 3 updated, 1 comments. A second look finds nothing left to do.");
  expect(output).toMatch(/Changed in Orchestra since the last import, so left alone \(1\):\n +#\d+ Cut the boards \(at the shop\)/);
  expect(output).toMatch(/Deleted in Orchestra, so not brought back \(1\):\n +g6/);
  expect(output).toMatch(/Comments edited in ClickUp since the last import, so the first version stays \(1\)/);
  expect(status).toBe(0);

  const bed = await task("g1");
  expect(bed.status).toBe("done");
  expect(bed.completed_at.toISOString()).toBe("2025-07-01T12:00:00.000Z");
  expect(await task("g2")).toMatchObject({ title: "Cut the boards (at the shop)", parent: "g1" });
  expect((await task("g6")).deleted_at).not.toBeNull();
  expect(await task("g3")).toMatchObject({ parent: null });
  expect(await task("g4")).toMatchObject({ parent: "g3" });
  expect(await task("g7")).toMatchObject({ parent: "g3" });
  expect((await comments("g1")).map((c) => c.source_id)).toEqual(["c1", "c2", "r1", "c9"]);
  const [log] = await sql`select changes, via from activity_log where entity_id = ${bed.id} and changes ? 'status'`;
  expect(log).toMatchObject({ via: "system", changes: { status: { from: "doing", to: "done" } } });
});

test("an edit made while the import runs is not written over", async () => {
  const next = gardenBackup();
  next[0].tasks.find((t) => t.id === "g5")!.name = "Pick a sunny spot";
  writeBackup(data, next);
  writeFileSync(choicesFile, JSON.stringify(gardenChoices));
  // Holds the task while the import has already read it, then saves an edit.
  const other = postgres(IMPORT_DB, { max: 1, onnotice: () => {} });
  const { number } = await task("g5");
  let output = "";
  let done: Promise<number | null>;
  await other.begin(async (t) => {
    await t`select set_config('orchestra.via', 'web', true)`;
    await t`select 1 from tasks where source_id = 'g5' for update`;
    const child = spawn("node", ["--import", "tsx", "scripts/import/index.ts", data, "--choices", choicesFile, "--write"], { env: envFor(IMPORT_DB) });
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    done = new Promise((resolve) => child.on("close", resolve));
    await expect.poll(async () => (await sql`select 1 from pg_stat_activity where datname = ${name} and wait_event_type = 'Lock'`).length, { timeout: 20_000 }).toBe(1);
    await t`update tasks set title = 'Pick a spot by the fence' where source_id = 'g5'`;
  });
  expect(await done!).toBe(0);
  await other.end();
  expect(output).toContain(`Changed in Orchestra while this ran, so left alone (1): #${number}`);
  expect(output).toMatch(/Imported: 0 new tasks, \d+ updated/);
  expect((await task("g5")).title).toBe("Pick a spot by the fence");
});

test.describe("refuses, and writes nothing,", () => {
  let before: Awaited<ReturnType<typeof everything>>;
  test.beforeEach(async () => {
    before = await everything();
  });
  test.afterEach(async () => {
    expect(await everything()).toEqual(before);
  });

  test("when a password is still in the backup, without repeating it", () => {
    const backup = gardenBackup();
    backup[2].tasks[0].markdown_description = "Shed lock\n\n**Password:** beans4ever";
    const { status, output } = importBackup(backup, ["--write"]);
    expect(status).toBe(1);
    expect(output).toContain("tasks/902-not-coming/x1.json");
    expect(output).not.toContain("beans4ever");
  });

  test("when only a doc or chat file shows that the backup was never cleaned", () => {
    writeBackup(data, gardenBackup());
    writeFileSync(choicesFile, JSON.stringify(gardenChoices));
    mkdirSync(path.join(data, "docs/d1-house"), { recursive: true });
    mkdirSync(path.join(data, "chat"), { recursive: true });
    writeFileSync(path.join(data, "docs/d1-house/shed.md"), "Password: beans4ever99\n");
    writeFileSync(path.join(data, "chat/crew.json"), JSON.stringify({ messages: [{ content: "the pin is 48213" }] }));
    const { status, output } = run(["--import", "tsx", "scripts/import/index.ts", data, "--choices", choicesFile, "--write"]);
    expect(status).toBe(1);
    expect(output).toContain("docs/d1-house/shed.md");
    expect(output).toContain("chat/crew.json");
    expect(output).not.toContain("beans4ever99");
  });

  test("when it gets the raw export", () => {
    writeBackup(data, gardenBackup());
    writeFileSync(path.join(data, "review.md"), "# Secrets removed\n");
    const { status, output } = run(["--import", "tsx", "scripts/import/index.ts", data, "--choices", choicesFile, "--write"]);
    expect(status).toBe(1);
    expect(output).toContain("raw export");
  });

  test("when a list or a person has no decision", () => {
    const { status, output } = importBackup(gardenBackup(), ["--write"], { lists: { "900": { do: "import" }, "902": { do: "skip" } }, people: { "101": "me", "102": "other" } });
    expect(status).toBe(1);
    expect(output).toContain('List "Old plans" (901) has no decision');
    expect(output).toContain("Pat Neighbor (103) wrote");
  });

  test("when a task file is missing", () => {
    writeBackup(data, gardenBackup());
    rmSync(path.join(data, "tasks/900-garden/g2.json"));
    writeFileSync(choicesFile, JSON.stringify(gardenChoices));
    const { status, output } = run(["--import", "tsx", "scripts/import/index.ts", data, "--choices", choicesFile, "--write"]);
    expect(status).toBe(1);
    expect(output).toContain("should have 6 tasks, and 5 are in the folder");
  });

  test("to write to a database on another computer without --live", () => {
    writeBackup(data, gardenBackup());
    const { status, output } = run(
      ["--import", "tsx", "scripts/import/index.ts", data, "--choices", choicesFile, "--write"],
      "postgres://me:hunter2@db.example.com/orchestra",
    );
    expect(status).toBe(1);
    expect(output).toContain("--live");
    expect(output).not.toContain("hunter2");
  });
});

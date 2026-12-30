// Runs the real seed script against a database of its own, next to the one the other tests share.
import { spawnSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";

const url = new URL(TEST_DB);
const name = `${url.pathname.slice(1)}_seed`;
url.pathname = `/${name}`;
const SEED_DB = url.href;

function run(script: string[], database = SEED_DB) {
  const { status, stdout, stderr } = spawnSync("node", script, {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: database, DATABASE_URL_UNPOOLED: "", POSTGRES_URL_NON_POOLING: "", OWNER_NAME: "Sam", OWNER_TZ: "America/New_York" },
  });
  return { status, output: stdout + stderr };
}
const seed = (...args: string[]) => run(["--import", "tsx", "scripts/seed/index.ts", ...args]);

const connect = () => postgres(SEED_DB, { max: 1, onnotice: () => {} });
/** A forced seed wants the database to itself, so let go of it meanwhile. */
async function forceSeed() {
  await sql.end();
  const result = seed("--force");
  sql = connect();
  return result;
}

test.describe.configure({ mode: "serial" });

let sql: postgres.Sql;
test.beforeAll(async () => {
  const admin = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  await admin`drop database if exists ${admin(name)}`;
  await admin`create database ${admin(name)}`;
  await admin.end();
  sql = connect();
});
test.afterAll(() => sql.end());

const counts = async () => {
  const [row] = await sql`
    select (select count(*)::int from tasks) as tasks, (select count(*)::int from lists) as lists,
      (select count(*)::int from actors) as actors, (select count(*)::int from activity_log) as history`;
  return row;
};

test("asks for the migrations first", () => {
  const { status, output } = seed();
  expect(status).toBe(1);
  expect(output).toContain("npm run migrate");
});

test("fills an empty database", async () => {
  expect(run(["scripts/migrate.mjs"]).status).toBe(0);
  const { status, output } = seed();
  expect(output).toContain("seed: added");
  expect(status).toBe(0);

  const n = await counts();
  expect(n.tasks).toBeGreaterThanOrEqual(38);
  expect(n.actors).toBe(3);
  const groups = await sql`select distinct status, priority from tasks where deleted_at is null`;
  expect(groups).toHaveLength(20); // every status with every priority, and with none
});

test("the history says who did what, how, and in the past", async () => {
  const by = await sql`
    select a.handle, array_agg(distinct g.via order by g.via) as via from activity_log g join actors a on a.id = g.actor_id group by 1 order by 1`;
  expect([...by]).toEqual([
    { handle: "claude", via: ["mcp"] },
    { handle: "gemini", via: ["api"] },
    { handle: "sam", via: ["web"] },
  ]);
  const [h] = await sql`
    select bool_and(at >= before) as in_order, max(at) < now() - interval '20 minutes' as all_past, max(at) - min(at) > interval '30 days' as spread
    from (select created_at as at, lag(created_at, 1, '-infinity') over (order by id) as before from activity_log) x`;
  expect(h).toEqual({ in_order: true, all_past: true, spread: true });
});

test("times on the tasks match their history", async () => {
  const [wrong] = await sql`
    select count(*)::int as n from tasks t
    where t.created_at <> (select min(created_at) from activity_log where entity_id = t.id)
      or t.updated_at <> (select max(created_at) from activity_log where entity_id = t.id)
      or (t.status = 'done') <> (t.completed_at is not null)
      or t.completed_at > now() - interval '20 minutes'`;
  expect(wrong.n).toBe(0);
});

test("nothing else is dated today either", async () => {
  const [recent] = await sql`
    select count(*)::int as n from (
      select created_at as at from comments
      union all select created_at from messages
      union all select greatest(created_at, updated_at, replied_at) from mentions
      union all select greatest(created_at, updated_at, answered_at) from requests
      union all select greatest(created_at, updated_at) from docs
      union all select greatest(created_at, updated_at) from lists
      union all select greatest(created_at, read_at) from owner_replies
    ) x where at > now() - interval '20 minutes'`;
  expect(recent.n).toBe(0);
});

test("the triggers work again afterwards", async () => {
  const off = await sql`select tgname from pg_trigger where not tgisinternal and tgenabled <> 'O'`;
  expect([...off]).toEqual([]);
});

test("a forced seed wants the database to itself, so nobody's changes are moved into the past", async () => {
  const before = await counts(); // this test's own connection stays open
  const { status, output } = seed("--force");
  expect(status).toBe(1);
  expect(output).toContain("Something else is connected");
  expect(await counts()).toEqual(before);
});

test("refuses a database that is in use, unless forced", async () => {
  const before = await counts();
  const { status, output } = seed();
  expect(status).toBe(1);
  expect(output).toContain("--force");
  expect(await counts()).toEqual(before);

  const [old] = await sql`select id, title, created_at::text, updated_at::text from tasks order by number limit 1`;
  expect((await forceSeed()).status).toBe(0);
  const after = await counts();
  expect(after).toEqual({ tasks: before.tasks * 2, lists: before.lists * 2, actors: before.actors, history: before.history * 2 });
  const [same] = await sql`select id, title, created_at::text, updated_at::text from tasks where id = ${old.id}`;
  expect(same).toEqual(old);
  // Agents save by title, which only works while each title is used once.
  const twice = await sql`select title from docs group by 1 having count(*) > 1`;
  expect([...twice]).toEqual([]);
});

test("a database with only a doc in it counts as in use", async () => {
  const other = `${name}_docs`;
  const admin = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  await admin`drop database if exists ${admin(other)}`;
  await admin`create database ${admin(other)}`;
  await admin.end();
  const target = new URL(SEED_DB);
  target.pathname = `/${other}`;
  expect(run(["scripts/migrate.mjs"], target.href).status).toBe(0);
  const db = postgres(target.href, { max: 1 });
  const [me] = await db`insert into actors (kind, handle, display_name) values ('human', 'sam', 'Sam') returning id`;
  const [doc] = await db`insert into docs (title, created_by, updated_by) values ('Mine', ${me.id}, ${me.id}) returning id`;
  const { status, output } = run(["--import", "tsx", "scripts/seed/index.ts"], target.href);
  expect(status).toBe(1);
  expect(output).toContain("1 docs");

  // The app writes the guide for agents by itself on the first visit, so that one doesn't count.
  await db`insert into server_settings (name, value) values ('agent_guide_doc', ${doc.id})`;
  await db.end();
  expect(run(["--import", "tsx", "scripts/seed/index.ts"], target.href).status).toBe(0);
});

test("stops before the first write when an agent's limit is too low", async () => {
  await sql`update actors set posts_per_hour = 1 where handle = 'claude'`;
  const before = await counts();
  const { status, output } = await forceSeed();
  expect(status).toBe(1);
  expect(output).toContain("over its limit of 1 an hour");
  expect(await counts()).toEqual(before);
  await sql`update actors set posts_per_hour = 60 where handle = 'claude'`;
});

test("won't send notifications to a device that is on", async () => {
  await sql`insert into push_devices (address, label) values ('test-device', 'Test')`;
  const before = await counts();
  const { status, output } = await forceSeed();
  expect(status).toBe(1);
  expect(output).toContain("A device gets notifications");
  expect(await counts()).toEqual(before);
  await sql`update push_devices set removed_at = now()`;
});

test("won't wake an agent that is really in use", async () => {
  await sql`update actors set trigger_mode = 'poll' where handle = 'claude'`;
  const before = await counts();
  const { status, output } = await forceSeed();
  expect(status).toBe(1);
  expect(output).toContain("@claude is a working agent");
  expect(await counts()).toEqual(before);
});

test("never touches a database on another computer, even when forced", () => {
  const { status, output } = run(["--import", "tsx", "scripts/seed/index.ts", "--force"], "postgres://me:hunter2@db.example.com/orchestra");
  expect(status).toBe(1);
  expect(output).toContain("on this computer");
  expect(output).not.toContain("hunter2");
  // Read as localhost by one parser and as the other host by the driver.
  const odd = run(["--import", "tsx", "scripts/seed/index.ts"], "postgres://localhost#@db.example.com/orchestra");
  expect(odd.output).toContain("on this computer");
});

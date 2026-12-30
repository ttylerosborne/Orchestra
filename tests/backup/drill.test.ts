// The restore drill: back up a filled database, restore it somewhere empty, and check that nothing is missing.
// Runs the same scripts as the nightly backup. CI runs it on every pull request.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";

const ADMIN = process.env.E2E_DATABASE_URL || "postgres://postgres:postgres@localhost:5432/orchestra_test";
const PASSPHRASE = "a made-up passphrase for tests";
const at = (name: string) => {
  const url = new URL(ADMIN);
  url.pathname = `/${name}`;
  return url.href;
};
const LIVE = "backup_drill_live";
const SCRATCH = "backup_drill_scratch";
const NEW = "backup_drill_new";
// Stands in for the public role every Supabase project has.
const PUBLIC_ROLE = "anon";

const admin = postgres(ADMIN, { max: 1, onnotice: () => {} });
let live: postgres.Sql;
let madeRole = false;

async function emptyDatabase(name: string) {
  await admin`drop database if exists ${admin(name)} with (force)`;
  await admin`create database ${admin(name)}`;
}

function run(command: string, args: string[], env: Record<string, string>) {
  const { status, stdout, stderr } = spawnSync(command, args, { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", ...env } });
  return { status, output: stdout + stderr };
}
const folder = () => mkdtempSync(path.join(tmpdir(), "backup-drill-"));
const backup = (dir: string, env = {}) =>
  run("node", ["scripts/backup/backup.mjs", dir], { BACKUP_DATABASE_URL: at(LIVE), SCRATCH_DATABASE_URL: at(SCRATCH), BACKUP_PASSPHRASE: PASSPHRASE, ...env });
const restore = (file: string, env = {}) => run("npm", ["run", "-s", "restore", "--", file], { RESTORE_DATABASE_URL: at(NEW), BACKUP_PASSPHRASE: PASSPHRASE, ...env });
/** Tables, columns, defaults, indexes, triggers, functions and row level security, as pg_dump writes them. */
const structure = (name: string) => {
  const { status, output } = run("pg_dump", ["--schema-only", "--schema=public", "--no-owner", "--no-privileges", at(name)], {});
  expect(status, output).toBe(0);
  return output.replace(/^\\(un)?restrict .*$/gm, "");
};
const tablesIn = async (name: string) => {
  const sql = postgres(at(name), { max: 1 });
  const [{ n }] = await sql`select count(*)::int as n from pg_tables where schemaname = 'public'`;
  await sql.end();
  return n;
};

beforeAll(async () => {
  await emptyDatabase(LIVE);
  const env = { DATABASE_URL: at(LIVE), DATABASE_URL_UNPOOLED: "", POSTGRES_URL_NON_POOLING: "", OWNER_NAME: "Sam" };
  for (const script of [["scripts/migrate.mjs"], ["--import", "tsx", "scripts/seed/index.ts"]]) {
    const { status, output } = run("node", script, env);
    expect(status, output).toBe(0);
  }
  live = postgres(at(LIVE), { max: 1, onnotice: () => {} });
  const [{ there }] = await admin`select exists (select 1 from pg_roles where rolname = ${PUBLIC_ROLE}) as there`;
  if (!there) {
    await admin`create role ${admin(PUBLIC_ROLE)}`;
    madeRole = true;
  }
});
beforeEach(async () => {
  await emptyDatabase(SCRATCH);
  await emptyDatabase(NEW);
});
afterAll(async () => {
  await live?.end();
  for (const name of [LIVE, SCRATCH, NEW]) await admin`drop database if exists ${admin(name)} with (force)`;
  if (madeRole) await admin`drop role ${admin(PUBLIC_ROLE)}`;
  await admin.end();
});

describe("a backup", () => {
  test("comes back whole in a new database, structure and all, and works there", async () => {
    const dir = folder();
    const made = backup(dir);
    expect(made.status, made.output).toBe(0);
    expect(made.output).toContain("all the same");
    const [file, ...others] = readdirSync(dir);
    expect(others).toEqual([]);
    expect(file).toMatch(/^orchestra-\d{8}T\d{6}Z\.dump\.gpg$/);

    // What a new Supabase project does: its public role may use every new table.
    const target = postgres(at(NEW), { max: 1, onnotice: () => {} });
    await target`alter default privileges in schema public grant all on tables to ${target(PUBLIC_ROLE)}`;
    const restored = restore(path.join(dir, file));
    expect(restored.status, restored.output).toBe(0);

    expect(structure(NEW)).toBe(structure(LIVE));
    const tables = (await live`select tablename as name from pg_tables where schemaname = 'public' order by 1`).map((t) => t.name);
    expect(tables).toContain("tasks");
    const all = (sql: postgres.Sql, table: string) => sql`select to_jsonb(x)::text as row from ${sql(table)} x order by 1`;
    for (const table of tables) expect([...(await all(target, table))], table).toEqual([...(await all(live, table))]);

    const open = await target`
      select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and has_table_privilege(${PUBLIC_ROLE}, oid, 'select')`;
    expect([...open], "tables the public role can read").toEqual([]);

    // Numbering carries on after the last task, and history is still written.
    const [last] = await target`select max(number)::int as number from tasks`;
    const [list] = await target`select id, created_by from lists limit 1`;
    const [task] = await target`
      insert into tasks (title, list_id, created_by, updated_by) values ('After the restore', ${list.id}, ${list.created_by}, ${list.created_by}) returning id, number::int`;
    expect(task.number).toBeGreaterThan(last.number);
    expect((await target`select 1 from activity_log where entity_id = ${task.id}`).length).toBe(1);
    await target.end();
  });

  test("can't be read without the passphrase", async () => {
    const dir = folder();
    expect(backup(dir).status).toBe(0);
    const file = path.join(dir, readdirSync(dir)[0]);
    const bytes = readFileSync(file);
    expect(bytes.includes("PGDMP"), "the start of an unlocked dump").toBe(false);
    expect(bytes.includes("activity_log")).toBe(false);

    const wrong = restore(file, { BACKUP_PASSPHRASE: "some other passphrase entirely" });
    expect(wrong.status).toBe(1);
    expect(wrong.output).toContain("gpg failed");
    expect(await tablesIn(NEW)).toBe(0);
  });

  test.each([
    ["cut short", (bytes: Buffer) => bytes.subarray(0, bytes.length - 2000)],
    // The data itself is all there, so only gpg's check at the very end can tell.
    ["changed in its last bytes", (bytes: Buffer) => Buffer.from(bytes.map((b, i) => (i === bytes.length - 5 ? b ^ 1 : b)))],
  ])("that was %s is refused, and leaves nothing half restored", async (_, damage) => {
    const dir = folder();
    expect(backup(dir).status).toBe(0);
    const file = path.join(dir, readdirSync(dir)[0]);
    writeFileSync(file, damage(readFileSync(file)));
    expect(restore(file).status).toBe(1);
    expect(await tablesIn(NEW)).toBe(0);
  });

  test("is thrown away when the restored copy has the right rows with something else in them", () => {
    const real = spawnSync("sh", ["-c", "command -v pg_restore"], { encoding: "utf8" }).stdout.trim();
    const bin = folder();
    writeFileSync(
      path.join(bin, "pg_restore"),
      `#!/bin/sh\n"${real}" "$@" || exit 1\n[ "$1" = --version ] || psql -qc "update lists set name = name || '!' where id = (select id from lists limit 1)"\n`,
    );
    chmodSync(path.join(bin, "pg_restore"), 0o755);
    const dir = folder();
    const { status, output } = backup(dir, { PATH: `${bin}:${process.env.PATH}` });
    expect(status).toBe(1);
    expect(output).toMatch(/doesn't match:\nactivity_log.*\nlists/);
    expect(readdirSync(dir)).toEqual([]);
  });

  test("never goes over a database that is in use", async () => {
    const dir = folder();
    expect(backup(dir).status).toBe(0);
    const before = await live`select count(*)::int as n from tasks`;
    const { status, output } = restore(path.join(dir, readdirSync(dir)[0]), { RESTORE_DATABASE_URL: at(LIVE) });
    expect(status).toBe(1);
    expect(output).toContain("already has");
    expect([...(await live`select count(*)::int as n from tasks`)]).toEqual([...before]);
  });

  test.each([
    ["the database can't be reached", { BACKUP_DATABASE_URL: "postgres://postgres:hunter2@localhost:1/none" }, "ECONNREFUSED"],
    ["it isn't Orchestra's database", { BACKUP_DATABASE_URL: at(NEW) }, "no Orchestra tables"],
    ["the scratch database is in use", { SCRATCH_DATABASE_URL: at(LIVE) }, "already has"],
    ["the passphrase is missing", { BACKUP_PASSPHRASE: "" }, "not set"],
  ])("fails and leaves no file when %s", (_, env, says) => {
    const dir = folder();
    const { status, output } = backup(dir, env);
    expect(status).toBe(1);
    expect(output).toContain(says);
    expect(output).not.toContain("hunter2");
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("storing it", () => {
  // Stands in for GitHub: a release is a folder, and a file in it is an asset.
  const FAKE_GH = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const [what, verb, ...rest] = process.argv.slice(2), dir = process.env.FAKE_RELEASE;
if (what === "api") console.log(process.env.FAKE_PRIVATE);
else if (verb === "view") {
  if (!fs.existsSync(dir)) { console.error("release not found"); process.exit(1); }
  console.log(JSON.stringify({ assets: fs.readdirSync(dir).map((name) => ({ name })) }));
} else if (verb === "create") fs.mkdirSync(dir);
else if (verb === "upload") {
  if (process.env.FAKE_FULL) { console.error("no room"); process.exit(1); }
  fs.copyFileSync(rest[1], path.join(dir, path.basename(rest[1])));
} else if (verb === "download") {
  const name = rest[rest.indexOf("--pattern") + 1];
  fs.writeFileSync(path.join(rest[rest.indexOf("--dir") + 1], name), fs.readFileSync(path.join(dir, name), "utf8") + (process.env.FAKE_BROKEN || ""));
} else if (verb === "delete-asset") fs.rmSync(path.join(dir, rest[1]));
else process.exit(9);
`;
  const NAME = "orchestra-20261230T073700Z.dump.gpg";
  const saved = async () => (await live`select value from server_settings where name = 'last_backup_at'`).map((r) => r.value);

  function setUp() {
    const root = folder();
    const bin = path.join(root, "bin");
    const made = path.join(root, "made");
    const release = path.join(root, "release");
    mkdirSync(bin);
    mkdirSync(made);
    writeFileSync(path.join(bin, "gh"), FAKE_GH);
    chmodSync(path.join(bin, "gh"), 0o755);
    writeFileSync(path.join(made, NAME), "locked");
    const store = (env = {}) =>
      run("node", ["scripts/backup/store.mjs", made], {
        PATH: `${bin}:${process.env.PATH}`, GH_REPO: "someone/backups", GH_TOKEN: "x", BACKUP_DATABASE_URL: at(LIVE), FAKE_RELEASE: release, FAKE_PRIVATE: "true", ...env,
      });
    return { made, release, store };
  }
  beforeEach(async () => {
    await live`delete from server_settings where name = 'last_backup_at'`;
  });

  test("makes the release the first time, and tells Orchestra when the backup was made", async () => {
    const { release, store } = setUp();
    const { status, output } = store();
    expect(status, output).toBe(0);
    expect(readdirSync(release)).toEqual([NAME]);
    expect(await saved()).toEqual(["2026-12-30T07:37:00Z"]);
  });

  test("keeps the newest 30 and leaves other files alone", async () => {
    const { made, release, store } = setUp();
    mkdirSync(release);
    const days = Array.from({ length: 31 }, (_, i) => `orchestra-202611${String(i + 1).padStart(2, "0")}T073700Z.dump.gpg`);
    for (const name of [...days, "keep-me.txt"]) copyFileSync(path.join(made, NAME), path.join(release, name));
    expect(store().status).toBe(0);
    expect(readdirSync(release).sort()).toEqual(["keep-me.txt", ...days.slice(2), NAME].sort());
  });

  test.each([
    ["the repository is public", { FAKE_PRIVATE: "false" }, "not private"],
    ["the upload fails", { FAKE_FULL: "1" }, "no room"],
    ["GitHub stored something else", { FAKE_BROKEN: "x" }, "not what was sent"],
  ])("when %s it fails, removes nothing old, and doesn't tell Orchestra", async (_, env, says) => {
    const { made, release, store } = setUp();
    if (!("FAKE_PRIVATE" in env)) {
      mkdirSync(release);
      for (let i = 10; i < 45; i++) copyFileSync(path.join(made, NAME), path.join(release, `orchestra-202601${i}T073700Z.dump.gpg`));
    }
    const { status, output } = store(env);
    expect(status).toBe(1);
    expect(output).toContain(says);
    expect(await saved()).toEqual([]);
    if (existsSync(release)) expect(readdirSync(release), "a bad copy is not left behind").not.toContain(NAME);
    if (existsSync(release)) expect(readdirSync(release).filter((n) => n.startsWith("orchestra-202601"))).toHaveLength(35);
    else expect(env).toHaveProperty("FAKE_PRIVATE");
  });
});

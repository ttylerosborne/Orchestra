// A second server on the demo data (npm run seed), for tests that need screens with something on them.
import { execFileSync, spawn } from "node:child_process";
import postgres from "postgres";
import { TEST_DB, TEST_PASSWORD } from "../../../playwright.config";
import { multiply } from "./multiply";

export type Demo = { baseURL: string; database: string; paths: Record<"list" | "task" | "doc" | "version", string>; stop: () => Promise<void> };

/** Its own database and port, so nothing here meets the data of the other tests. `times` adds that many years of finished work. */
export async function startDemo(name: string, port: number, { times = 1 } = {}): Promise<Demo> {
  const url = new URL(TEST_DB);
  const dbName = `${url.pathname.slice(1)}_${name}`;
  const admin = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  await admin`drop database if exists ${admin(dbName)} with (force)`;
  await admin`create database ${admin(dbName)}`;
  await admin.end();
  url.pathname = `/${dbName}`;

  const env = {
    ...process.env,
    DATABASE_URL: url.href,
    DATABASE_URL_UNPOOLED: "",
    POSTGRES_URL_NON_POOLING: "",
    ORCHESTRA_PASSWORD: TEST_PASSWORD,
    SESSION_SECRET: "e2e-session-secret", // the same as the main test server, so the owner is signed in here too
    OWNER_NAME: "Tyler",
    E2E: "1",
    LOCAL_FILES_DIR: `test-results/files-${name}`,
  };
  execFileSync("node", ["scripts/migrate.mjs"], { env });
  execFileSync("node", ["--import", "tsx", "scripts/seed/index.ts"], { env });

  const sql = postgres(url.href, { max: 1, onnotice: () => {} });
  if (times > 1) await multiply(sql, times);
  // The fullest of each, always from the original data.
  const [found] = await sql<{ list: string; task: string; doc: string; version: string }[]>`
    select
      (select l.id from lists l join tasks t on t.list_id = l.id where not l.archived group by l.id order by count(*) desc, l.id limit 1) as list,
      (select t.id from tasks t where t.deleted_at is null and t.number < 10000
        order by (select count(*) from comments c where c.task_id = t.id) desc, t.number limit 1) as task,
      d.id as doc, g.id::text as version
    from docs d join activity_log g on g.entity_id = d.id and g.changes ? 'body_md'
    where d.deleted_at is null and d.number < 10000 order by length(d.body_md) desc, g.id limit 1`;
  await sql.end();

  const baseURL = `http://localhost:${port}`;
  // Anything already there would answer in place of the demo.
  if (await fetch(baseURL).then(() => true, () => false)) throw new Error(`something else is running on port ${port}, which the ${name} server needs`);
  // Straight to Next, not through npx, so that stopping it stops the server itself.
  const server = spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", String(port)], { env, stdio: "ignore" });
  const stop = async () => {
    if (server.exitCode !== null) return;
    const gone = new Promise((resolve) => server.once("exit", resolve));
    server.kill();
    await gone;
  };
  for (let tries = 0; ; tries++) {
    if (await fetch(`${baseURL}/login`).then((r) => r.ok, () => false)) break;
    if (server.exitCode !== null) throw new Error(`the ${name} server stopped. Is something else on port ${port}?`);
    if (tries > 120) {
      await stop();
      throw new Error(`the ${name} server didn't start`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const paths = { list: `/lists/${found.list}`, task: `/tasks/${found.task}`, doc: `/docs/${found.doc}`, version: `/docs/${found.doc}/history/${found.version}` };
  return { baseURL, database: url.href, paths, stop };
}

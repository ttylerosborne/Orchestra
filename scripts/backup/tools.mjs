// Shared by the backup scripts. docs/backups.md explains how they fit together.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import postgres from "postgres";

const isLocal = (host) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

/** Splits a database address into the settings pg_dump reads, so the password never shows in a list of running programs. */
export function pgEnv(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new Error("The database address can't be read. It should look like postgres://user:password@host:5432/postgres");
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error("The database address should start with postgres://");
  if (url.port === "6543") throw new Error("This is the address on port 6543, which can't make backups. Use the one on port 5432 (session pooler).");
  if (/^db\..+\.supabase\.co$/.test(url.hostname) && process.env.GITHUB_ACTIONS) {
    throw new Error("GitHub can't reach Supabase's direct address. Use the session pooler address, with pooler.supabase.com in it.");
  }
  return {
    PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)) || "postgres",
    PGSSLMODE: isLocal(url.hostname) ? "prefer" : "require",
  };
}

export function connect(address) {
  const env = pgEnv(address);
  return postgres({
    host: env.PGHOST,
    port: Number(env.PGPORT),
    username: env.PGUSER,
    password: env.PGPASSWORD,
    database: env.PGDATABASE,
    ssl: env.PGSSLMODE === "require" ? "require" : false,
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
}

export function checkPassphrase(passphrase) {
  if (!passphrase) throw new Error("BACKUP_PASSPHRASE is not set.");
  if (/[\r\n]/.test(passphrase)) throw new Error("BACKUP_PASSPHRASE must be a single line.");
  if (passphrase.length < 20) throw new Error("BACKUP_PASSPHRASE is too short. Use at least 20 characters.");
  return passphrase;
}

/**
 * Runs programs with each one's output going into the next, like a | b in a shell, and fails if any of them does.
 * Returns what the last one printed. A step with a `secret` reads it from file descriptor 3.
 */
export async function pipe(...steps) {
  const running = [];
  const ends = [];
  steps.forEach(({ command, args, env, secret }, i) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: [i ? "pipe" : "ignore", "pipe", "pipe", secret ? "pipe" : "ignore"] });
    let errors = "";
    child.stderr.on("data", (text) => (errors = (errors + text).slice(-4000)));
    ends.push(
      new Promise((resolve) => {
        child.on("error", (e) => resolve(`${command} could not start: ${e.message}`));
        child.on("close", (code, signal) => resolve(code === 0 ? null : `${command} failed (${signal ?? code}): ${errors.trim()}`));
      }),
    );
    // A step that stops early breaks the pipe into it. Its own exit code already says why.
    if (secret) child.stdio[3].on("error", () => {}).end(secret);
    // When a step ends early, close the pipe into it, or the step before would wait forever to be read.
    if (i) child.on("error", () => running[i - 1].stdout.destroy()).on("close", () => running[i - 1].stdout.destroy());
    if (i) running[i - 1].stdout.on("error", () => {}).pipe(child.stdin.on("error", () => {}));
    running.push(child);
  });
  const output = [];
  running.at(-1).stdout.on("data", (chunk) => output.push(chunk));
  const problems = (await Promise.all(ends)).filter(Boolean);
  if (problems.length) throw new Error(problems.join("\n"));
  return Buffer.concat(output).toString("utf8");
}

/** Gives gpg an empty home of its own, so it never touches or remembers anything on this computer. */
export async function withGpg(passphrase, work) {
  const home = await mkdtemp(path.join(tmpdir(), "gpg-"));
  const gpg = (...args) => ({
    command: "gpg",
    args: ["--homedir", home, "--batch", "--yes", "--quiet", "--no-symkey-cache", "--pinentry-mode", "loopback", "--passphrase-fd", "3", ...args],
    secret: checkPassphrase(passphrase),
  });
  try {
    return await work({
      encrypt: (file) => gpg("--symmetric", "--cipher-algo", "AES256", "--s2k-digest-algo", "SHA512", "--s2k-count", "65011712", "--compress-algo", "none", "--output", file),
      decrypt: (file) => gpg("--decrypt", file),
      /** Unlocks the whole file and throws the result away. Fails if anything in it was changed. */
      check: (file) => gpg("--output", "/dev/null", "--decrypt", file),
    });
  } finally {
    await pipe({ command: "gpgconf", args: ["--homedir", home, "--kill", "all"] }).catch(() => {});
    await rm(home, { recursive: true, force: true });
  }
}

/** Row count and a checksum of every row, for each table, and where each number sequence has got to. */
export async function fingerprint(sql) {
  await sql`select set_config('timezone', 'UTC', false), set_config('statement_timeout', '0', false)`;
  const relations = await sql`
    select c.relname as name, c.relkind = 'S' as is_sequence from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'S')
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
    order by 1`;
  const tables = {};
  const sequences = {};
  for (const { name, is_sequence } of relations) {
    if (is_sequence) {
      const [row] = await sql`select last_value::text as at from ${sql(`public.${name}`)}`;
      sequences[name] = row.at;
    } else {
      const [row] = await sql`
        select count(*)::text as rows, coalesce(sum(hashtextextended(whole_row::text, 0)::numeric), 0)::text as checksum
        from ${sql(`public.${name}`)} as whole_row`;
      tables[name] = `${row.rows} rows, checksum ${row.checksum}`;
    }
  }
  return { tables, sequences };
}

/** What a restored copy got wrong, in words. Empty when it matches. */
export function differences(source, copy) {
  const wrong = [];
  for (const name of new Set([...Object.keys(source.tables), ...Object.keys(copy.tables)])) {
    if (source.tables[name] !== copy.tables[name]) wrong.push(`${name}: ${source.tables[name] ?? "missing"} in the database, ${copy.tables[name] ?? "missing"} in the copy`);
  }
  for (const [name, at] of Object.entries(source.sequences)) {
    // Sequences move on while a backup runs, so a copy that is further along is fine.
    if (!(name in copy.sequences) || BigInt(copy.sequences[name]) < BigInt(at)) wrong.push(`${name}: at ${at} in the database, ${copy.sequences[name] ?? "missing"} in the copy`);
  }
  return wrong;
}

/** Runs a script's main function and turns a problem into one message and exit code 1. */
export function run(main) {
  main().catch((e) => {
    console.error(`backup: ${e.message || e.code || e}`);
    process.exit(1);
  });
}

import { afterEach, describe, expect, test, vi } from "vitest";
import { checkPassphrase, differences, pgEnv, pipe } from "../../scripts/backup/tools.mjs";

afterEach(() => vi.unstubAllEnvs());

describe("the database address", () => {
  test("is split up for pg_dump, with the password decoded and Vercel's extra settings dropped", () => {
    expect(pgEnv("postgres://postgres.abc:p%40ss%2Fword@aws-1-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require&supa=base-pooler.x")).toEqual({
      PGHOST: "aws-1-us-east-1.pooler.supabase.com",
      PGPORT: "5432",
      PGUSER: "postgres.abc",
      PGPASSWORD: "p@ss/word",
      PGDATABASE: "postgres",
      PGSSLMODE: "require",
    });
    expect(pgEnv("postgres://postgres:postgres@localhost/x")).toMatchObject({ PGPORT: "5432", PGSSLMODE: "prefer" });
  });

  test.each([
    ["postgres://u:hunter2@aws-1-us-east-1.pooler.supabase.com:6543/postgres", "port 5432"],
    ["https://u:hunter2@example.com/", "postgres://"],
    ["hunter2", "can't be read"],
  ])("a wrong one says what to do, without repeating the password", (address, hint) => {
    let message = "";
    try {
      pgEnv(address);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain(hint);
    expect(message).not.toContain("hunter2");
  });

  test("the direct address is refused on GitHub, which can't reach it, but works at home", () => {
    const direct = "postgres://postgres:x@db.abc.supabase.co:5432/postgres";
    vi.stubEnv("GITHUB_ACTIONS", "");
    expect(pgEnv(direct).PGHOST).toBe("db.abc.supabase.co");
    vi.stubEnv("GITHUB_ACTIONS", "true");
    expect(() => pgEnv(direct)).toThrow("session pooler");
  });
});

test("a missing, short or two-line passphrase is refused", () => {
  expect(() => checkPassphrase(undefined)).toThrow("not set");
  expect(() => checkPassphrase("x".repeat(19))).toThrow("at least 20");
  expect(() => checkPassphrase(`${"x".repeat(20)}\ny`)).toThrow("single line");
  expect(checkPassphrase("x".repeat(20))).toBe("x".repeat(20));
});

test("a copy that differs is caught, and one whose numbering moved on is not", () => {
  const source = { tables: { tasks: "2 rows, checksum 5", docs: "1 rows, checksum 9" }, sequences: { tasks_number_seq: "10" } };
  const same = structuredClone(source);
  expect(differences(source, same)).toEqual([]);
  expect(differences(source, { ...same, sequences: { tasks_number_seq: "11" } })).toEqual([]);
  expect(differences(source, { ...same, sequences: { tasks_number_seq: "9" } })).toHaveLength(1);
  expect(differences(source, { ...same, sequences: {} })).toHaveLength(1);
  // The same number of rows, with something else in them.
  expect(differences(source, { ...same, tables: { ...same.tables, tasks: "2 rows, checksum 6" } })).toEqual([expect.stringContaining("tasks")]);
  expect(differences(source, { ...same, tables: { tasks: same.tables.tasks } })).toEqual([expect.stringContaining("missing in the copy")]);
  expect(differences(source, { ...same, tables: { ...same.tables, extra: "0 rows, checksum 0" } })).toEqual([expect.stringContaining("extra")]);
});

test("a pipe fails when any step in it fails, not only the last", async () => {
  const node = (code: string) => ({ command: process.execPath, args: ["-e", code] });
  await expect(pipe(node("console.log('half'); process.exit(3)"), node("process.stdin.resume()"))).rejects.toThrow("(3)");
  // More than a pipe holds, into a step that stops without reading it: this must fail, not wait forever.
  const flood = node("process.stdout.write('x'.repeat(5_000_000))");
  await expect(pipe(flood, node("console.error('stopped early'); process.exit(4)"))).rejects.toThrow("stopped early");
  await expect(pipe(flood, { command: "no-such-program", args: [] })).rejects.toThrow("could not start");
  await expect(pipe({ command: "no-such-program", args: [] })).rejects.toThrow("could not start");
  expect(await pipe(node("console.log('whole')"), node("process.stdin.pipe(process.stdout)"))).toBe("whole\n");
});

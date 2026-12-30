// Makes one encrypted backup, and proves it by restoring it into an empty scratch database and comparing every row.
// Usage: node scripts/backup/backup.mjs <folder>, with BACKUP_DATABASE_URL, BACKUP_PASSPHRASE and SCRATCH_DATABASE_URL set.
// Only a proven backup gets its final name. Run by .github/workflows/backup.yml.
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { restoreInto } from "./restore-into.mjs";
import { checkPassphrase, connect, differences, fingerprint, pgEnv, pipe, run, withGpg } from "./tools.mjs";

run(async () => {
  const { BACKUP_DATABASE_URL: source, SCRATCH_DATABASE_URL: scratch } = process.env;
  const folder = process.argv[2];
  if (!folder) throw new Error("Say which folder to put the backup in.");
  if (!source) throw new Error("BACKUP_DATABASE_URL is not set.");
  if (!scratch) throw new Error("SCRATCH_DATABASE_URL is not set.");
  const passphrase = checkPassphrase(process.env.BACKUP_PASSPHRASE);
  const env = pgEnv(source);

  const startedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const file = path.join(folder, `orchestra-${startedAt.replace(/[-:]/g, "")}.dump.gpg`);
  const unproven = `${file}.unproven`;
  await mkdir(folder, { recursive: true });

  try {
    const sql = connect(source);
    let before;
    try {
      // The snapshot makes pg_dump see exactly the rows that were counted, even if someone saves meanwhile.
      before = await sql.begin("isolation level repeatable read read only", async (tx) => {
        const [{ ready }] = await tx`select to_regclass('public.tasks') is not null and to_regclass('public.schema_migrations') is not null as ready`;
        if (!ready) throw new Error("There are no Orchestra tables in that database. Check BACKUP_DATABASE_URL.");
        const [{ snapshot }] = await tx`select pg_export_snapshot() as snapshot`;
        const seen = await fingerprint(tx);
        await withGpg(passphrase, (gpg) =>
          pipe({ command: "pg_dump", args: ["--format=custom", "--schema=public", "--no-owner", "--no-privileges", `--snapshot=${snapshot}`], env }, gpg.encrypt(unproven)),
        );
        return seen;
      });
    } finally {
      await sql.end();
    }

    await restoreInto(scratch, unproven, passphrase);
    const copy = connect(scratch);
    const wrong = differences(before, await fingerprint(copy).finally(() => copy.end()));
    if (wrong.length) throw new Error(`The restored copy doesn't match:\n${wrong.join("\n")}`);

    await rename(unproven, file);
    const rows = Object.values(before.tables).reduce((sum, t) => sum + parseInt(t), 0);
    console.log(`backup: ${path.basename(file)}, ${(await stat(file)).size} bytes. Restored it and compared ${Object.keys(before.tables).length} tables, ${rows} rows: all the same.`);
  } finally {
    await rm(unproven, { force: true });
  }
});

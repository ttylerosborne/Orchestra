// Keeps an encrypted backup as a file on the "backups" release of a private GitHub repository, then removes all but the
// newest 30, and tells Orchestra when the backup was made.
// Usage: node scripts/backup/store.mjs <folder>, with GH_REPO, GH_TOKEN and BACKUP_DATABASE_URL set.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { connect, pipe, run } from "./tools.mjs";

const KEEP = 30;
const NAME = /^orchestra-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.dump\.gpg$/;

const gh = (...args) => pipe({ command: "gh", args });

async function checksum(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

run(async () => {
  const { GH_REPO: repo, BACKUP_DATABASE_URL: source } = process.env;
  const folder = process.argv[2];
  if (!folder || !repo || !source) throw new Error("store.mjs needs a folder, GH_REPO and BACKUP_DATABASE_URL.");
  const names = (await readdir(folder)).filter((name) => NAME.test(name));
  if (names.length !== 1) throw new Error(`Expected one backup in ${folder}, found ${names.length}.`);
  const [name] = names;

  // Encrypted or not, backups don't belong where anyone can download them.
  if ((await gh("api", `repos/${repo}`, "--jq", ".private")).trim() !== "true") throw new Error(`${repo} is not private, so the backup was not stored.`);

  const release = async () => JSON.parse(await gh("release", "view", "backups", "--json", "assets")).assets.map((a) => a.name);
  await release().catch(() => gh("release", "create", "backups", "--title", "Orchestra backups", "--notes", "Encrypted nightly backups. To restore one, read docs/backups.md in the Orchestra repository."));
  await gh("release", "upload", "backups", path.join(folder, name));

  const check = await mkdtemp(path.join(tmpdir(), "stored-"));
  try {
    await gh("release", "download", "backups", "--pattern", name, "--dir", check);
    if ((await checksum(path.join(check, name))) !== (await checksum(path.join(folder, name)))) {
      await gh("release", "delete-asset", "backups", name, "--yes"); // or it would look like the newest good one
      throw new Error("What GitHub stored is not what was sent.");
    }
  } finally {
    await rm(check, { recursive: true, force: true });
  }

  // Only now that a new one is safe. The names sort by date. Files with other names are left alone.
  const old = (await release()).filter((n) => NAME.test(n)).sort().reverse().slice(KEEP);
  for (const n of old) await gh("release", "delete-asset", "backups", n, "--yes");

  const at = name.replace(NAME, "$1-$2-$3T$4:$5:$6Z");
  const sql = connect(source);
  try {
    await sql`
      insert into server_settings (name, value) values ('last_backup_at', ${at})
      on conflict (name) do update set value = excluded.value, updated_at = now()`;
  } finally {
    await sql.end();
  }
  console.log(`backup: stored ${name}, removed ${old.length} old, and told Orchestra`);
});

// Restores a backup into a new, empty database.
// Usage: BACKUP_PASSPHRASE=... RESTORE_DATABASE_URL=... npm run restore -- orchestra-20261230T073700Z.dump.gpg
import { restoreInto } from "./restore-into.mjs";
import { connect, fingerprint, run } from "./tools.mjs";

run(async () => {
  const { RESTORE_DATABASE_URL: target, BACKUP_PASSPHRASE: passphrase } = process.env;
  const file = process.argv[2];
  if (!file) throw new Error("Say which backup file to restore.");
  if (!target) throw new Error("RESTORE_DATABASE_URL is not set.");
  await restoreInto(target, file, passphrase);
  const sql = connect(target);
  const { tables } = await fingerprint(sql).finally(() => sql.end());
  for (const [name, found] of Object.entries(tables)) console.log(`${name}: ${found.split(",")[0]}`);
  console.log("backup: restored");
});

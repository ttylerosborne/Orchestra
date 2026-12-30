# Backups

Supabase's free plan keeps no backups, so Orchestra makes its own every night.

Each night a GitHub workflow copies the live database, encrypts the copy with your passphrase, restores that encrypted file into an empty throwaway database, and compares every row. Only a copy that matches is kept. The last 30 are kept, in a private repository, because anyone can download what this public one stores.

If a night fails, GitHub emails whoever last changed the schedule. And if no backup arrives for 36 hours, the health check fails too.

**Not in the backup:** the contents of attached files. Those are in Supabase Storage, not in the database. A restored Orchestra lists them but can't open them until they are copied over (step 6 below). If the old Supabase project is gone, they are lost.

## Set it up once

1. Make a **private** repository, for example `orchestra-backups`, with a README so it isn't empty.
2. Add this file to it as `.github/workflows/backup.yml`:

   ```yaml
   name: Back up Orchestra
   on:
     schedule:
       - cron: "37 7 * * *" # 2:37 or 3:37 at night in New York
     workflow_dispatch:
   permissions:
     contents: write
   jobs:
     backup:
       uses: ttylerosborne/orchestra/.github/workflows/backup.yml@main
       secrets:
         database_url: ${{ secrets.BACKUP_DATABASE_URL }}
         passphrase: ${{ secrets.BACKUP_PASSPHRASE }}
   ```

3. In that repository, open Settings, then Secrets and variables, then Actions, and add two secrets:
   - `BACKUP_DATABASE_URL`: in Supabase, press Connect and copy the **Session pooler** address (it has `pooler.supabase.com` and port `5432` in it), with your database password filled in. The direct address doesn't work, because GitHub can't reach it.
   - `BACKUP_PASSPHRASE`: a new password of 20 characters or more. **Save it in your password manager first.** Without it, no backup can ever be opened, and GitHub never shows a secret again.
4. In the Actions tab, open "Back up Orchestra" and press Run workflow. When it is green, Status in Orchestra's Settings shows the time of the backup.

If you change the database password in Supabase, change `BACKUP_DATABASE_URL` too. If you change the passphrase, keep the old one for 30 days, since the older backups still need it.

## Restore one

You need this repository with `npm ci` done, `gpg` and a `pg_restore` of version 17 or newer, but not newer than the database you restore into (on a Mac: `brew install gnupg postgresql@17`, then `export PATH="$(brew --prefix postgresql@17)/bin:$PATH"`).

1. Download a file from the `backups` release in the private repository.
2. Make a new Supabase project. A restore only goes into an empty database, never over one that is in use.
3. Restore into it, with the new project's session pooler address:

   ```sh
   export BACKUP_PASSPHRASE='...'
   export RESTORE_DATABASE_URL='postgres://...'
   npm run restore -- ~/Downloads/orchestra-20261230T073700Z.dump.gpg
   ```

   It prints how many rows each table got. If anything goes wrong it changes nothing.
4. In Vercel, connect the project to the new Supabase project and redeploy. The deploy adds any newer migrations and sets up the timers for retries again.
5. In the private repository, change `BACKUP_DATABASE_URL` to the new project's address and run the workflow once. Otherwise the old database keeps being backed up, and the new one isn't.
6. Copy the files in the old project's `orchestra-files` bucket to a bucket with the same name in the new one, with the same paths. Don't delete the old project before that.
7. Everything is back to how it was on the night of the backup, access included. In Settings, revoke again any agent key you revoked since then, and press "Sign out everywhere".

To only look inside a backup, restore it into an empty Postgres 17 (or newer) database on your own computer the same way.

`npm run test:backup` does all of this with made-up data, and CI runs it on every pull request.

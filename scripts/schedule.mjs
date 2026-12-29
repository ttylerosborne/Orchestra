// Has the live database call Orchestra every minute while a webhook or a notification is waiting to be sent.
// Vercel's free plan only runs scheduled jobs once a day, so this uses Supabase's pg_cron and pg_net.
// Runs in every production build, after the migrations. Running it again changes nothing.
import { randomBytes } from "node:crypto";
import postgres from "postgres";

// The same order as migrate.mjs, so both use the same database.
const url =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL;
const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
if (process.env.VERCEL_ENV !== "production" || !url || !domain) {
  console.log("schedule: skipped, this is not a production build on Vercel with a database");
  process.exit(0);
}

const RETRY = `
  select net.http_post(
    url := (select value from public.server_settings where name = 'site_url') || '/api/cron/webhooks',
    headers := jsonb_build_object('content-type', 'application/json',
      'authorization', 'Bearer ' || (select value from public.server_settings where name = 'cron_key')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000)
  where exists (select 1 from public.webhook_deliveries where status = 'pending' and next_attempt_at <= now())
    or exists (select 1 from public.push_notifications where status = 'pending' and next_attempt_at <= now())`;
// pg_cron logs every run and never clears the log.
const TIDY = `delete from cron.job_run_details where end_time < now() - interval '3 days'`;

const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
try {
  await sql`
    insert into server_settings (name, value) values ('cron_key', ${randomBytes(32).toString("base64url")})
    on conflict (name) do nothing`;
  await sql`
    insert into server_settings (name, value) values ('site_url', ${`https://${domain}`})
    on conflict (name) do update set value = excluded.value, updated_at = now()`;
  await sql`create extension if not exists pg_cron`;
  await sql`create extension if not exists pg_net`;
  await sql`select cron.schedule('orchestra-webhook-retries', '* * * * *', ${RETRY})`;
  await sql`select cron.schedule('orchestra-tidy-cron-log', '17 4 * * *', ${TIDY})`;
  console.log("schedule: webhook retries run every minute");
} catch (e) {
  // Webhooks still go out right away without this. Only retries wait, so it isn't worth failing the deploy.
  console.warn(`schedule: could not set up webhook retries: ${e.message}`);
} finally {
  await sql.end();
}

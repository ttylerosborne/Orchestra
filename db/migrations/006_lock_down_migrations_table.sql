-- The migration runner makes schema_migrations itself, so it missed the row level security
-- that every other table has. Supabase serves the public schema over its own API, and this
-- table decides which migrations run.
alter table schema_migrations enable row level security;

-- All access goes through the Orchestra server, which connects as the database owner.
-- Supabase's public API roles need nothing here, now or for tables added later.
-- A plain Postgres (local work, tests) doesn't have these roles, so check first.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
      execute format('alter default privileges in schema public revoke all on tables from %I', r);
      execute format('alter default privileges in schema public revoke all on sequences from %I', r);
    end if;
  end loop;
end $$;

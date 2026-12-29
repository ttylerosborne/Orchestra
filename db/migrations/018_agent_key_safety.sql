-- Agent keys: an optional end date, a line in history for every change, and a count of requests for the limit.
-- Uploads: a note of each one that was started, so the ones never finished can be cleared out.

alter table api_keys
  add column expires_at timestamptz, -- null: never
  add column updated_by uuid references actors(id); -- who last changed it, for history

-- A table of its own, not activity_log: only the owner may see it, and everything in activity_log goes out to agents
-- in GET /api/v1/changes. It also means the version that is live while this runs never meets a kind of row it doesn't know.
create table agent_key_events (
  id bigint generated always as identity primary key,
  agent_id uuid not null references actors(id),
  actor_id uuid not null references actors(id), -- who did it
  action text not null check (action in ('created', 'rotated', 'revoked', 'updated')),
  changes jsonb not null,
  via text not null,
  created_at timestamptz not null default now()
);
create index agent_key_events_agent_idx on agent_key_events (agent_id, id desc);
alter table agent_key_events enable row level security;

-- Holds the short start of a key, never the key or its hash. Only the owner can change keys,
-- so a change that doesn't say who made it (from code older than this) was the owner's.
create function log_agent_key() returns trigger language plpgsql as $$
declare
  act text;
  diff jsonb;
  replaced text;
begin
  if tg_op = 'INSERT' then
    -- Making a new key ends the old one in the same transaction, and now() is the same all through it.
    select prefix into replaced from api_keys where actor_id = new.actor_id and id <> new.id and revoked_at = now() limit 1;
    act := case when replaced is null then 'created' else 'rotated' end;
    diff := jsonb_build_object('key', jsonb_build_object('from', replaced, 'to', new.prefix));
  elsif new.revoked_at is not null and old.revoked_at is null then
    act := 'revoked';
    diff := jsonb_build_object('key', jsonb_build_object('from', new.prefix, 'to', null));
  elsif new.expires_at is distinct from old.expires_at then
    act := 'updated';
    diff := jsonb_build_object('expires_at', jsonb_build_object('from', old.expires_at, 'to', new.expires_at));
  else
    return new;
  end if;
  insert into agent_key_events (agent_id, actor_id, action, changes, via)
  values (new.actor_id, coalesce(new.updated_by, (select id from actors where kind = 'human')), act, diff,
    coalesce(nullif(current_setting('orchestra.via', true), ''), 'web'));
  return new;
end $$;
-- last_used_at changes on every request, so the trigger only runs for the columns it is about.
create trigger api_keys_activity after insert or update of revoked_at, expires_at on api_keys
  for each row execute function log_agent_key();

-- How many requests each agent sent in the minute that started at started_at. One row per agent, not user data.
create table request_counts (
  actor_id uuid primary key references actors(id) on delete cascade,
  started_at timestamptz not null default now(),
  count integer not null default 1
);
alter table request_counts enable row level security;

-- Uploads on their way in. The row goes when the file is attached, so what is left after a day was never finished.
-- The cleanup only removes files listed here. It never guesses from what is missing in attachments, because
-- after restoring an older backup that would take files that were attached since.
create table pending_uploads (
  storage_path text primary key,
  started_at timestamptz not null default now()
);
create index pending_uploads_started_idx on pending_uploads (started_at);
alter table pending_uploads enable row level security;

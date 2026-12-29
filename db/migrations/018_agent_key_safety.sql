-- Agent keys: an optional end date, a line in history for every change, and a count of requests for the limit.

alter table api_keys
  add column expires_at timestamptz, -- null: never
  add column updated_by uuid references actors(id); -- who last changed it, for history

-- Not log_activity(): the row is about the agent, and what matters is what happened to its key, never the hash.
-- entity_id is the agent, so the history of all its keys is in one place. Only the owner can change keys,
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
  insert into activity_log (actor_id, entity_type, entity_id, action, changes, via)
  values (coalesce(new.updated_by, (select id from actors where kind = 'human')), 'agent_key', new.actor_id, act, diff,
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

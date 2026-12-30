-- Tyler's own devices that sign in with a token instead of a browser cookie, which is how the iPhone app does it.

-- The password is exchanged once for a token. Only its hash is kept. Settings of his, like push_devices, so no history trigger.
create table owner_devices (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(), -- a token that isn't used for a long time stops working
  revoked_at timestamptz
);
alter table owner_devices enable row level security;

-- Which of his devices made a change through the API. Null for everything else.
alter table activity_log add column device_id uuid references owner_devices(id);

-- The same function as in 008, and it now also notes the device.
create or replace function log_activity() returns trigger language plpgsql as $$
declare
  actor uuid;
  diff jsonb := '{}'::jsonb;
  act text;
  k text;
  via_setting text := coalesce(nullif(current_setting('orchestra.via', true), ''), 'web');
  device_setting uuid := nullif(current_setting('orchestra.device', true), '')::uuid;
  skip text[] := array['updated_at', 'search', 'updated_by', 'position', 'created_at', 'created_by'];
begin
  if tg_op = 'INSERT' then
    act := 'created';
    actor := coalesce(to_jsonb(new)->>'updated_by', to_jsonb(new)->>'author_id')::uuid;
  else
    actor := (to_jsonb(new)->>'updated_by')::uuid;
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      if not (k = any(skip)) and (to_jsonb(new)->k) is distinct from (to_jsonb(old)->k) then
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', to_jsonb(old)->k, 'to', to_jsonb(new)->k));
      end if;
    end loop;
    if diff <> '{}'::jsonb then
      act := case when diff ? 'deleted_at' and to_jsonb(new)->>'deleted_at' is not null then 'deleted' else 'updated' end;
    elsif (to_jsonb(new)->'position') is distinct from (to_jsonb(old)->'position') then
      act := 'reordered';
      diff := jsonb_build_object('position', jsonb_build_object('from', to_jsonb(old)->'position', 'to', to_jsonb(new)->'position'));
    else
      return new;
    end if;
  end if;
  insert into activity_log (actor_id, entity_type, entity_id, action, changes, via, device_id)
  values (actor, tg_argv[0], new.id, act, diff, via_setting, device_setting);
  return new;
end $$;

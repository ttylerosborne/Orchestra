-- The history trigger read new.deleted_at directly, which only tasks have, so every update to a
-- table without that column failed (renaming or archiving a list). Read it through jsonb instead,
-- which gives null when the column doesn't exist. Nothing else in the function changed.
create or replace function log_activity() returns trigger language plpgsql as $$
declare
  actor uuid;
  diff jsonb := '{}'::jsonb;
  act text;
  k text;
  via_setting text := coalesce(nullif(current_setting('orchestra.via', true), ''), 'web');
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
    if diff = '{}'::jsonb then
      return new;
    end if;
    act := case when diff ? 'deleted_at' and to_jsonb(new)->>'deleted_at' is not null then 'deleted' else 'updated' end;
  end if;
  insert into activity_log (actor_id, entity_type, entity_id, action, changes, via)
  values (actor, tg_argv[0], new.id, act, diff, via_setting);
  return new;
end $$;

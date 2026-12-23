-- GET /api/v1/changes is built on activity_log, so everything a client would need to copy has to leave
-- a row there. Dragging a task or list into a new order didn't: position is left out of history on purpose.
-- A change to position alone now gets a row of its own with the action 'reordered', which history screens skip.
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
    if diff <> '{}'::jsonb then
      act := case when diff ? 'deleted_at' and to_jsonb(new)->>'deleted_at' is not null then 'deleted' else 'updated' end;
    elsif (to_jsonb(new)->'position') is distinct from (to_jsonb(old)->'position') then
      act := 'reordered';
      diff := jsonb_build_object('position', jsonb_build_object('from', to_jsonb(old)->'position', 'to', to_jsonb(new)->'position'));
    else
      return new;
    end if;
  end if;
  insert into activity_log (actor_id, entity_type, entity_id, action, changes, via)
  values (actor, tg_argv[0], new.id, act, diff, via_setting);
  return new;
end $$;

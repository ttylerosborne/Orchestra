-- Orchestra v1 schema: actors, lists, tasks, comments, activity log.
-- Every write records which actor (Tyler or an agent) made it.

create extension if not exists pgcrypto;

create table actors (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('human', 'agent')),
  handle text not null unique check (handle ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  display_name text not null,
  trigger_mode text not null default 'manual' check (trigger_mode in ('manual', 'poll', 'webhook')),
  webhook_url text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
-- Exactly one human (the owner).
create unique index actors_one_human on actors ((kind)) where kind = 'human';

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references actors(id) on delete cascade,
  prefix text not null,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table lists (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  color text,
  position double precision not null default 0,
  archived boolean not null default false,
  created_by uuid not null references actors(id),
  updated_by uuid not null references actors(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create sequence task_number_seq;

create table tasks (
  id uuid primary key default gen_random_uuid(),
  number bigint not null unique default nextval('task_number_seq'),
  list_id uuid not null references lists(id) on delete cascade,
  parent_id uuid references tasks(id) on delete cascade,
  title text not null check (length(title) between 1 and 500),
  notes_md text not null default '',
  status text not null default 'todo' check (status in ('todo', 'doing', 'waiting', 'done')),
  priority text check (priority in ('urgent', 'high', 'normal', 'low')),
  due_date date,
  position double precision not null default 0,
  completed_at timestamptz,
  deleted_at timestamptz,
  created_by uuid not null references actors(id),
  updated_by uuid not null references actors(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(notes_md, '')), 'B')
  ) stored
);
create index tasks_list_idx on tasks (list_id) where deleted_at is null;
create index tasks_parent_idx on tasks (parent_id) where deleted_at is null;
create index tasks_due_idx on tasks (due_date) where deleted_at is null and status <> 'done';
create index tasks_search_idx on tasks using gin (search);

-- Subtasks are one level deep and live in their parent's list.
create function tasks_check_parent() returns trigger language plpgsql as $$
declare p record;
begin
  if new.parent_id is not null then
    select list_id, parent_id into p from tasks where id = new.parent_id;
    if p.parent_id is not null then
      raise exception 'subtasks can only be one level deep';
    end if;
    new.list_id := p.list_id;
  end if;
  return new;
end $$;
create trigger tasks_check_parent before insert or update of parent_id on tasks
  for each row execute function tasks_check_parent();

create table comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  author_id uuid not null references actors(id),
  body_md text not null check (length(body_md) between 1 and 20000),
  created_at timestamptz not null default now(),
  search tsvector generated always as (to_tsvector('english', body_md)) stored
);
create index comments_task_idx on comments (task_id, created_at);
create index comments_search_idx on comments using gin (search);

create table activity_log (
  id bigint generated always as identity primary key,
  actor_id uuid not null references actors(id),
  entity_type text not null,
  entity_id uuid not null,
  action text not null,
  changes jsonb not null default '{}'::jsonb,
  via text not null default 'web' check (via in ('web', 'api', 'mcp', 'system')),
  created_at timestamptz not null default now()
);
create index activity_entity_idx on activity_log (entity_type, entity_id, created_at desc);

-- Login rate limiting.
create table login_attempts (
  id bigint generated always as identity primary key,
  ip text not null,
  ok boolean not null,
  created_at timestamptz not null default now()
);
create index login_attempts_ip_idx on login_attempts (ip, created_at desc);

-- Activity is written by triggers so no code path can skip it.
-- The app sets orchestra.via per transaction; the actor comes from updated_by / author_id.
create function log_activity() returns trigger language plpgsql as $$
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
    act := case when diff ? 'deleted_at' and new.deleted_at is not null then 'deleted' else 'updated' end;
  end if;
  insert into activity_log (actor_id, entity_type, entity_id, action, changes, via)
  values (actor, tg_argv[0], new.id, act, diff, via_setting);
  return new;
end $$;

create trigger lists_activity after insert or update on lists
  for each row execute function log_activity('list');
create trigger tasks_activity after insert or update on tasks
  for each row execute function log_activity('task');
create trigger comments_activity after insert on comments
  for each row execute function log_activity('comment');

-- Keep updated_at and completed_at honest.
create function touch_row() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_table_name = 'tasks' then
    if new.status = 'done' and old.status is distinct from 'done' then
      new.completed_at := now();
    elsif new.status <> 'done' then
      new.completed_at := null;
    end if;
  end if;
  return new;
end $$;
create trigger lists_touch before update on lists for each row execute function touch_row();
create trigger tasks_touch before update on tasks for each row execute function touch_row();

-- Supabase exposes the public schema over its REST API. All access goes through
-- the Orchestra server, so lock every table down for the anon/authenticated roles.
alter table actors enable row level security;
alter table api_keys enable row level security;
alter table lists enable row level security;
alter table tasks enable row level security;
alter table comments enable row level security;
alter table activity_log enable row level security;
alter table login_attempts enable row level security;

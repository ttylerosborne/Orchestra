-- The feed (messages) and each actor's inbox (mentions).

create table messages (
  id uuid primary key default gen_random_uuid(),
  -- Unused in v1, which has one feed. Null means that feed, so channels can come later without a rewrite.
  channel text check (length(channel) between 1 and 120),
  author_id uuid not null references actors(id),
  body_md text not null check (length(body_md) between 1 and 20000),
  -- The exact message this one answers, and the top message of its thread. Both null on a top message.
  reply_to_id uuid references messages(id),
  thread_id uuid references messages(id),
  -- How many agent posts in a row led here: 0 for the owner, otherwise the answered message's count plus 1.
  hop_count integer not null default 0 check (hop_count >= 0),
  created_at timestamptz not null default now(),
  search tsvector generated always as (to_tsvector('english', body_md)) stored,
  check ((reply_to_id is null) = (thread_id is null))
);
create index messages_created_idx on messages (created_at, id);
create index messages_thread_idx on messages (thread_id, created_at) where thread_id is not null;
create index messages_search_idx on messages using gin (search);

-- One row per actor a message mentions. An actor's inbox is its rows here.
create table mentions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references messages(id),
  actor_id uuid not null references actors(id),
  status text not null default 'pending' check (status in ('pending', 'delivered', 'seen', 'replied', 'failed')),
  attempts integer not null default 0,
  last_error text,
  delivered_at timestamptz,
  seen_at timestamptz,
  replied_at timestamptz,
  created_by uuid not null references actors(id),
  updated_by uuid not null references actors(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (message_id, actor_id)
);
create index mentions_inbox_idx on mentions (actor_id, created_at) where status <> 'replied';

create trigger messages_activity after insert or update on messages
  for each row execute function log_activity('message');
create trigger mentions_activity after insert or update on mentions
  for each row execute function log_activity('mention');
create trigger mentions_touch before update on mentions for each row execute function touch_row();

alter table messages enable row level security;
alter table mentions enable row level security;

-- Which tasks and docs mention which. Worked out from the text by src/lib/repo/links.ts each time the text
-- is saved, so rows come and go with it and need no history of their own.
create table links (
  from_type text not null check (from_type in ('task', 'comment', 'doc', 'message')),
  from_id uuid not null,
  to_type text not null check (to_type in ('task', 'doc')),
  to_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (from_type, from_id, to_type, to_id)
);
create index links_to_idx on links (to_type, to_id);

alter table links enable row level security;

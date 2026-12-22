-- Docs: markdown pages that Tyler and agents both read and write.
-- Titles are not unique. The upsert in src/lib/repo/docs.ts matches on lower(title).

create sequence doc_number_seq;

create table docs (
  id uuid primary key default gen_random_uuid(),
  number bigint not null unique default nextval('doc_number_seq'),
  title text not null check (length(title) between 1 and 500),
  body_md text not null default '',
  list_id uuid references lists(id) on delete set null,
  deleted_at timestamptz,
  created_by uuid not null references actors(id),
  updated_by uuid not null references actors(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('english', title), 'A') ||
    setweight(to_tsvector('english', body_md), 'B')
  ) stored
);
create index docs_updated_idx on docs (updated_at desc) where deleted_at is null;
create index docs_list_idx on docs (list_id) where deleted_at is null;
create index docs_title_idx on docs (lower(title)) where deleted_at is null;
create index docs_search_idx on docs using gin (search);

-- History keeps the old and new body on every edit, so an overwrite can be undone.
create trigger docs_activity after insert or update on docs
  for each row execute function log_activity('doc');
create trigger docs_touch before update on docs for each row execute function touch_row();

alter table docs enable row level security;

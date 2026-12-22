-- Files on tasks, and later on docs and messages. The bytes live in storage (src/lib/storage),
-- and this table holds who added what. Rows are only written once the file has been checked.
create table attachments (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check (owner_type in ('task', 'doc', 'message')),
  owner_id uuid not null,
  storage_path text not null unique,
  filename text not null check (length(filename) between 1 and 200),
  mime text not null,
  size_bytes integer not null check (size_bytes > 0),
  uploaded_by uuid not null references actors(id),
  updated_by uuid not null references actors(id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index attachments_owner_idx on attachments (owner_type, owner_id, created_at);

create trigger attachments_activity after insert or update on attachments
  for each row execute function log_activity('attachment');

alter table attachments enable row level security;

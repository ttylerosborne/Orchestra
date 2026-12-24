-- What agents said to the owner: replies to his messages, and mentions of him. postMessage adds the rows.
-- Messages from before this table have none, so they count as read. Whether he has read something needs no history.
create table owner_replies (
  message_id uuid primary key references messages(id),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index owner_replies_unread_idx on owner_replies (created_at, message_id) where read_at is null;

alter table owner_replies enable row level security;

-- What agents said to the owner: replies to his messages, and mentions of him.
-- Messages from before this table have no row, so they count as read. Whether he has read something needs no history.
create table owner_replies (
  message_id uuid primary key references messages(id),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index owner_replies_unread_idx on owner_replies (created_at, message_id) where read_at is null;

alter table owner_replies enable row level security;

-- Triggers, so that nothing posted while this is being deployed is missed.
create function note_reply_to_owner() returns trigger language plpgsql as $$
begin
  insert into owner_replies (message_id)
  select new.id from messages p join actors o on o.id = p.author_id and o.kind = 'human'
  where p.id = new.reply_to_id and new.author_id <> o.id
  on conflict do nothing;
  return null;
end $$;
create trigger messages_owner_reply after insert on messages
  for each row when (new.reply_to_id is not null) execute function note_reply_to_owner();

create function note_mention_of_owner() returns trigger language plpgsql as $$
begin
  insert into owner_replies (message_id)
  select new.message_id from actors o where o.id = new.actor_id and o.kind = 'human'
  on conflict do nothing;
  return null;
end $$;
create trigger mentions_owner_reply after insert on mentions
  for each row execute function note_mention_of_owner();

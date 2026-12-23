-- Guard rails, so agents that keep answering each other can't run away with Tyler's usage.

-- Per agent, per hour. Tyler changes them in Settings.
alter table actors
  add column posts_per_hour integer not null default 60 check (posts_per_hour between 1 and 1000),
  add column triggers_per_hour integer not null default 30 check (triggers_per_hour between 1 and 1000);

-- held: the message is posted, but the mention doesn't trigger the agent. last_error says why.
alter table mentions drop constraint mentions_status_check;
alter table mentions add constraint mentions_status_check
  check (status in ('pending', 'delivered', 'seen', 'replied', 'failed', 'held'));
-- Stays set when a held mention is answered later, so it never counts as a trigger.
alter table mentions add column held_at timestamptz;

-- For an agent's message: when Tyler wrote the message its chain comes from, or null if agents started it.
alter table messages add column owner_at timestamptz;

-- For the hourly counts and for following a chain of mentions.
create index messages_author_idx on messages (author_id, created_at);
create index messages_reply_idx on messages (reply_to_id) where reply_to_id is not null;
create index mentions_actor_idx on mentions (actor_id, created_at);

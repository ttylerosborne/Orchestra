-- Up to when the owner has read the feed. Agents have an inbox instead, so for them it means nothing.
-- Everything that is already there counts as read.
alter table actors add column feed_read_at timestamptz not null default now();

-- Webhooks: a mention of an agent in webhook mode is sent to its URL, signed, and retried if that fails.

-- Kept as is, not hashed, because every request is signed with it. Never returned by the API.
alter table actors add column webhook_secret text;

-- The queue. What the agent and the owner see (status, attempts, last error) is copied to mentions,
-- which has the history, so this table needs no history trigger of its own.
create table webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  mention_id uuid not null unique references mentions(id),
  -- cancelled: the agent read the mention itself, or left webhook mode, before a delivery got through.
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed', 'cancelled')),
  attempts integer not null default 0,
  -- When to try next. While an attempt runs it is a minute ahead, so a crash only delays the next one.
  next_attempt_at timestamptz not null default now(),
  response_status integer,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index webhook_deliveries_due_idx on webhook_deliveries (next_attempt_at) where status = 'pending';
alter table webhook_deliveries enable row level security;

-- Values the server makes for itself: the site's address and the key the retry job signs in with.
create table server_settings (
  name text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table server_settings enable row level security;

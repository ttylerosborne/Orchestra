-- Notifications on Tyler's own devices when an agent needs him.

-- A browser or phone that he turned notifications on for. Settings of his, like the ones on actors, so no history trigger.
create table push_devices (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'web_push' check (kind in ('web_push')), -- the iPhone app adds its own
  address text not null unique, -- where to send, given out by the browser's push service
  keys jsonb not null default '{}', -- what the message is encrypted with. Never returned by the API
  label text not null,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz,
  last_error text,
  removed_at timestamptz -- turned off here, or the push service said the device is gone
);
alter table push_devices enable row level security;

-- The queue, one row per device. It holds no text: that is read from the subject when it is sent.
create table push_notifications (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references push_devices(id),
  event text not null check (event in ('request', 'reply', 'mention', 'failed')),
  subject_id uuid not null, -- the request, the message (reply and mention), or the mention that failed
  -- cancelled: he read or answered it first, or turned this off.
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'cancelled')),
  held boolean not null default false, -- waited for the end of quiet hours
  attempts integer not null default 0,
  -- When to try next. While an attempt runs it is a minute ahead, so a crash only delays the next one.
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (device_id, event, subject_id)
);
create index push_notifications_due_idx on push_notifications (next_attempt_at) where status = 'pending';
alter table push_notifications enable row level security;

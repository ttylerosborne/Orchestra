-- Questions agents ask the owner: the "Needs me" inbox. One question per row, always about a task, doc or message.
create table requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('decide', 'review', 'answer')),
  question text not null check (question <> ''),
  choices text[] not null default '{}', -- what can be answered in one tap
  about_type text not null check (about_type in ('task', 'doc', 'message')),
  about_id uuid not null,
  asked_by uuid not null references actors(id),
  status text not null default 'open' check (status in ('open', 'answered', 'withdrawn')),
  answer text,
  answered_at timestamptz,
  answer_message_id uuid unique references messages(id), -- the feed message that told the agent
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references actors(id),
  check ((status = 'answered') = (answer is not null and answered_at is not null))
);
create index requests_open_idx on requests (created_at, id) where status = 'open';
create index requests_about_idx on requests (about_type, about_id);
create index requests_asked_by_idx on requests (asked_by, created_at, id);

create trigger requests_activity after insert or update on requests
  for each row execute function log_activity('request');
create trigger requests_touch before update on requests for each row execute function touch_row();

alter table requests enable row level security;

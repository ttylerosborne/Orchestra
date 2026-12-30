-- What went wrong lately, for the owner and the agents. The server writes it by itself and trims it after 30 days.
-- It is not user data, so it has no history trigger. Never holds request bodies, keys or full addresses.
create table error_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null check (source in ('web', 'api', 'mcp', 'system')),
  route text not null, -- the pattern, like "GET /api/v1/tasks/:id", so nothing a caller typed ends up here
  status integer not null,
  code text not null,
  message text not null,
  actor_id uuid references actors(id) -- null when nobody was signed in
);
create index error_log_at_idx on error_log (at, id);
create index error_log_actor_idx on error_log (actor_id, at);
alter table error_log enable row level security;

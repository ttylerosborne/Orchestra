-- Apps that sign in to the MCP server with OAuth instead of a key, such as Claude on the web and the iPhone.
-- Like api_keys, these hold credentials and not Tyler's data, so agents never see them in the change feed.
-- Only hashes are stored. Connections that were made are kept after they end: Settings shows them as history.

-- One row per approval on the connect screen. It becomes a live connection when the app trades in its code.
create table oauth_grants (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references actors(id), -- the agent the app works as
  client_id text not null, -- a name from OAUTH_CLIENTS in src/lib/oauth.ts
  redirect_uri text not null,
  code_hash text not null unique,
  code_challenge text not null,
  code_expires_at timestamptz not null,
  code_used_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  ended_by text check (ended_by in ('owner', 'newer', 'copied')) -- why it was revoked, for the history in Settings
);
create index oauth_grants_actor_idx on oauth_grants (actor_id) where revoked_at is null;

create table oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null references oauth_grants(id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz, -- when a refresh token was traded for the next one
  parent_id uuid references oauth_tokens(id) on delete set null, -- the refresh token this one was traded for
  created_at timestamptz not null default now()
);
create index oauth_tokens_grant_idx on oauth_tokens (grant_id, kind, expires_at);

alter table oauth_grants enable row level security;
alter table oauth_tokens enable row level security;

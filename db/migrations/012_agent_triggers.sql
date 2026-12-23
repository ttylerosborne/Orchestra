-- What Tyler sets per agent in Settings, next to trigger_mode, webhook_url and webhook_secret, and what he sees there.

-- Paused by Tyler: mentions of this agent are held. (active = false is stronger: it can't be mentioned at all.)
alter table actors add column paused boolean not null default false;
-- When the agent last asked for its inbox, so a silent one is easy to spot.
alter table actors add column last_inbox_at timestamptz;

-- When the latest try of a delivery ended. finished_at can be much later, when one is cancelled.
alter table webhook_deliveries add column last_attempt_at timestamptz;

-- A fourth way to trigger an agent: start a Claude Code routine, on Tyler's Claude subscription.

alter table actors drop constraint actors_trigger_mode_check;
alter table actors add constraint actors_trigger_mode_check check (trigger_mode in ('manual', 'poll', 'webhook', 'routine'));

alter table actors add column routine_url text;
-- Kept as is, because every start is sent with it. It can only start this one routine. Never returned by the API or shown again.
alter table actors add column routine_token text;

-- Where to watch the run that a delivery started.
alter table webhook_deliveries add column run_url text;

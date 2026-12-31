-- Which agent has a task. One at a time. Both columns are empty until someone claims it.
-- History needs nothing new: the trigger on tasks already logs every column that changes.
alter table tasks
  add column claimed_by uuid references actors(id),
  add column claimed_at timestamptz,
  add constraint tasks_claim_whole check ((claimed_by is null) = (claimed_at is null));
create index tasks_claimed_idx on tasks (claimed_by) where claimed_by is not null and deleted_at is null;

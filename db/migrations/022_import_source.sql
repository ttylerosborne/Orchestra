-- Where an imported row came from, so an import can run again without making a second copy.
-- source is the system ("clickup") and source_id is the id it had there. Both are null on everything made in Orchestra.
alter table lists add column source text, add column source_id text,
  add constraint lists_source_check check ((source is null) = (source_id is null));
alter table tasks add column source text, add column source_id text,
  add constraint tasks_source_check check ((source is null) = (source_id is null));
alter table comments add column source text, add column source_id text,
  add constraint comments_source_check check ((source is null) = (source_id is null));

create unique index lists_source_idx on lists (source, source_id) where source is not null;
create unique index tasks_source_idx on tasks (source, source_id) where source is not null;
create unique index comments_source_idx on comments (source, source_id) where source is not null;

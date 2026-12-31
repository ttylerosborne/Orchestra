-- A task's history looks up the task, its comments, files and questions by id alone. The old index starts with the
-- kind of thing, so that lookup read the whole log, which only ever grows. Ids are unique across kinds, so the new
-- index also does everything the old one did.
create index activity_entity_id_idx on activity_log (entity_id, created_at desc, id desc);
drop index activity_entity_idx;

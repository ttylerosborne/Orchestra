-- Tasks, comments and lists are soft deleted or archived, never removed. No code deletes these rows,
-- but the old "on delete cascade" meant one stray delete of a list would have taken every task and
-- comment in it. Now the database refuses to remove a row that still has others hanging off it.
alter table tasks
  drop constraint tasks_list_id_fkey,
  add constraint tasks_list_id_fkey foreign key (list_id) references lists(id) on delete restrict,
  drop constraint tasks_parent_id_fkey,
  add constraint tasks_parent_id_fkey foreign key (parent_id) references tasks(id) on delete restrict;
alter table comments
  drop constraint comments_task_id_fkey,
  add constraint comments_task_id_fkey foreign key (task_id) references tasks(id) on delete restrict;

create index tasks_deleted_idx on tasks (deleted_at desc) where deleted_at is not null;

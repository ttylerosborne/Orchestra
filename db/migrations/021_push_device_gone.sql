-- Tells a device the push service gave up on from one Tyler turned off himself. Only the first may turn itself on again.
alter table push_devices add column gone boolean not null default false;
update push_devices set gone = true where removed_at is not null and last_error in ('The push service answered 404', 'The push service answered 410');

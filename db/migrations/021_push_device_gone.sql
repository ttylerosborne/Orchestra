-- Tells a device the push service gave up on from one Tyler turned off himself. Only the first may turn itself on again.
-- Devices that were off before this stay off, because nothing recorded why.
alter table push_devices add column gone boolean not null default false;

-- What each task, comment and doc mentions, as it was written: a number, or a doc's title in lowercase.
-- What a mention points at is worked out when it is read, so it is right whichever side was saved last.
-- src/lib/repo/links.ts replaces a text's rows each time the text is saved, so they need no history of their own.
create table links (
  from_type text not null check (from_type in ('task', 'comment', 'doc', 'message')),
  from_id uuid not null,
  to_type text not null check (to_type in ('task', 'doc')),
  to_ref text not null,
  created_at timestamptz not null default now(),
  primary key (from_type, from_id, to_type, to_ref)
);
create index links_to_idx on links (to_type, to_ref);

alter table links enable row level security;

-- backfill: what was written before this table existed. The app reads markdown properly. This comes close
-- by first taking out code, web addresses and link text, and the next change to a text corrects its rows.
-- [0-9] and not the shorthand for a digit, which on some databases also matches digits that can't be cast.
with texts as (
  select 'task' as from_type, id as from_id, notes_md as body from tasks
  union all select 'comment', id, body_md from comments
  union all select 'doc', id, body_md from docs
),
prose as (
  select from_type, from_id,
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(body,
      '```.*?(?:```|$)', ' ', 'g'),
      '~~~.*?(?:~~~|$)', ' ', 'g'),
      '`[^`]*`', ' ', 'g'),
      '(?<!\[)\[[^][]*\]\([^)]*\)', ' ', 'g'),
      '(https?://|www\.)\S+', ' ', 'gi'),
      '<[^>]*>', ' ', 'g') as body
  from texts where body ~ '#[0-9]|\[\['
),
found as (
  select from_type, from_id, lower(m[1]) as to_type, lower(btrim(m[2])) as value
  from prose, regexp_matches(body, '\[\[(task|doc):([^][\n]+)\]\]', 'gi') m
  where length(m[2]) <= 500
  union all
  select from_type, from_id, 'task', m[1]
  from prose, regexp_matches(regexp_replace(body, '\[\[[^][]*\]\]', ' ', 'g'), '(?<![A-Za-z0-9_/#&=?%@.])#([0-9]{1,9})(?![A-Za-z0-9_]|[./-][A-Za-z0-9_])', 'g') m
)
insert into links (from_type, from_id, to_type, to_ref)
select distinct from_type, from_id, to_type, case when value ~ '^#?[0-9]{1,9}$' then ltrim(value, '#')::int::text else value end
from found
where value <> '' and (to_type = 'doc' or value ~ '^#?[0-9]{1,9}$');

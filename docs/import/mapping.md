# Moving from ClickUp to Orchestra

What becomes of everything in ClickUp, and how to run the import. The rules here are what `scripts/import` does, so change both together.

This repo is public. The decision for each real list, with its name and counts, is therefore not here. It is in the choices file, which lives with the project's private files.

Docs, files and chat history are not covered yet. That is plan task P10.3.

## Running it

The import reads the cleaned backup (the `data` folder of the private backup repo), never ClickUp itself.

```sh
npm run import:clickup -- <data folder> --choices <choices.json>            # says what it would do, writes nothing
npm run import:clickup -- <data folder> --choices <choices.json> --write    # does it
```

- Without `--write` it is a dry run, and the database itself refuses writes.
- `--write` only works on a database on this computer. A database anywhere else also needs `--live`, and Tyler's yes first (P10.5).
- `--all` shows every task behind a remark instead of the first ten.
- It stops before writing anything if a password or key is still in the backup, a task is missing, a list has no decision, or someone who wrote something isn't in the choices file.
- If ClickUp keeps refusing to hand over some task, `--incomplete` goes on without it. A subtask of it becomes a normal task.
- It writes in steps of 200. If it breaks off halfway, run it again and it carries on.

## Running it again

Every imported list, task and comment keeps its ClickUp id (`source` and `source_id`), so a second run finds what the first one made.

| Since the last import | What happens |
|---|---|
| Nothing changed | Nothing is written |
| Changed in ClickUp only | The task is updated, and history shows the change |
| Changed in Orchestra, by Tyler or an agent | It is left alone, whatever ClickUp says now, and the report lists it |
| Changed in Orchestra while the import runs | The same: it is left alone, and the report lists it |
| Deleted in Orchestra | It stays deleted. Anything new under it is left out, and a task that moved under it stays where it is |
| Made a subtask in ClickUp, but it has subtasks that stay | It is left alone, because subtasks only go one level deep |
| New comments in ClickUp | They are added |
| A comment edited in ClickUp | The first version stays, because Orchestra has no history for comments |
| Gone from the backup, or now skipped | It stays in Orchestra with its subtasks and links, and the report lists it |
| Someone gets their own handle in the choices file | Their tasks move to it. Their comments stay under "From ClickUp", with their name |

## The choices file

```json
{
  "lists": {
    "900": { "do": "import", "name": "Garden" },
    "901": { "do": "archive" },
    "902": { "do": "skip", "note": "why, for whoever reads this later" }
  },
  "people": {
    "101": "me",
    "102": { "handle": "helper", "name": "Helper" },
    "103": "other"
  },
  "statuses": { "sprouting": "waiting" }
}
```

- **lists**, by ClickUp id: `import`, `archive` (comes along, but hidden) or `skip`. `name` renames it.
- **people**, by ClickUp id: `me` is Tyler. An agent gets its Orchestra handle, and is made without a key if it isn't there yet. The handles `me`, `other` and `clickup` are taken. `other` is for everyone else: their things go under "From ClickUp", with their name in the text.
- **statuses** is only for names that aren't in the table below.

## Lists

Folders and spaces are dropped. Orchestra has one flat set of lists.

| ClickUp | Orchestra |
|---|---|
| Lists in use | A list |
| Archived lists, and everything in a space that is no longer used | An archived list |
| Empty lists | Skipped |
| Lists of records instead of tasks (agents, skills, jobs) | Ordinary lists of tasks. This needs no new feature. If agents get records of their own later, those lists can be archived |

## Statuses

Finished comes first: anything ClickUp counts as done or closed is `done`, whatever it is called.

| ClickUp | Orchestra |
|---|---|
| not started, scheduled, to do, backlog, planned, new, open, idle | `todo` |
| working, in progress, in review | `doing` |
| needs tyler, waiting, action required, question | `waiting` |
| closed, complete, done, cancelled, and any other finished status | `done` |
| Any other name | `doing` if it is a custom status, otherwise `todo`. The report lists each one |

- A status that says more than Orchestra's does, such as `cancelled` or `in review`, is kept in the notes. Orchestra has no cancelled status. If it gets one, the notes say which tasks need it.
- An open task that was archived in ClickUp becomes `done`, and its notes say so.

## Tasks

| ClickUp | Orchestra |
|---|---|
| Name, priority | Same |
| Description | Notes |
| Due date | Due date, in Tyler's time zone. A time of day goes in the notes |
| Created, updated and closed dates | Kept. History shows the import at the time it ran, as "system" |
| Creator | Creator, through the choices file |
| Order in the list | Kept the first time. A later import doesn't reorder what is here, and puts new tasks at about the place they have in ClickUp |
| Subtasks | Subtasks |
| Subtasks of subtasks | Moved up to the top task. The notes keep the path ("Was under: A > B") |
| A subtask in another list than its parent | Goes to the parent's list |
| A subtask whose parent isn't imported | An ordinary task, and the notes name the parent |
| Checklists | Checkboxes in the notes |
| Assignees, tags, start date, estimate, other lists it is in | Notes. Assignees are left out when it is only Tyler |
| Agent/Owner and other custom fields with a value | Notes |
| Waiting on, blocking and linked tasks | Notes, as links to the Orchestra tasks |
| A link back | Notes, "Open in ClickUp" |
| `#12` in a text | Still reads `#12`, but doesn't link, because it never meant Orchestra's task 12 |
| Watchers, time tracking, repeating, reminders, custom task types, activity history | Dropped |

What goes in the notes sits at the end, under "From ClickUp".

## Comments

| ClickUp | Orchestra |
|---|---|
| Text, with bold, links, lists, code and quotes | Markdown |
| Author and date | Kept |
| Replies | Ordinary comments that start with who and what they answer |
| Longer than 20,000 characters | Split into several |
| Without any text | Left out, and the report lists them |
| Assigned comments, resolved marks, reactions | Dropped |

## Questions for Tyler

One at a time, each a yes or no. The import does what is listed until he says otherwise.

1. Bring finished tasks along too, as done? (now: yes)
2. Bring lists that are records, such as agents and skills, as ordinary lists? (now: yes)
3. Is it fine that cancelled tasks become done, with "cancelled" in the notes? (now: yes)
4. Make open tasks that were archived in ClickUp done, with their old status in the notes? (now: yes)
5. Keep the "Open in ClickUp" link in the notes, even though it stops working if the account closes? (now: yes)

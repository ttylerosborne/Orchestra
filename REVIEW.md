# How to review a pull request here

For any agent asked to review a change. `/code-review` also reads it when the session started inside this repo. The steps around a review (when, by whom, where it is recorded) are in "Review before merge" in `AGENTS.md`.

You are a second pair of eyes. Start from the diff and what the plan task asks for, not from the author's explanation of why it is right. The pull request lists what the task asks for. If it doesn't, and you can't open the task, say under "Not checked" that you couldn't tell whether the task is done. Your job is to find what breaks for Tyler or his agents, not to restyle the code.

## What counts as important

Report these as important. They should be fixed before the merge.

- **Lost or wrong data.** A hard delete, an overwrite without history, a write outside `tx(via, ...)`, a wrong or missing actor, or two people editing at once and one edit vanishing silently.
- **A way in.** A page, server action, route or MCP tool that works without the owner's session or a valid agent key. A new table without row level security. SQL built from strings. User text rendered as HTML. A secret or private data in code, logs, tests or the pull request.
- **A migration that is unsafe on live data.** It fails or locks on existing rows, edits a merged file, reuses a number, or needs the new code to be live first (migrations run during the build, while the old code is still serving).
- **A broken promise to API users.** A changed or removed field, a wrong status code, a 500 for bad input, or something the web can do that the API can't (signing in and managing agent keys are Tyler's alone, and must not work with an agent key).
- **A test that can't fail.** Assertions loosened, skipped or missing for the behavior the task asked for. Ask of each new test: would it fail if the feature were removed?
- **A dead end on the iPhone.** Something that only works with hover, a keyboard or drag, and has no tap version.
- **The task isn't done.** Something the plan task asks for is missing and the pull request doesn't say so.

## Check every time

- Any other open pull request that changes the same area: same migration number, same function, or a guess about a screen that has since merged.
- Free tier limits: queries that load everything, work done on every keystroke, history rows written on autosave (the database is 500 MB, request bodies are capped at 4.5 MB).
- Empty, very long, deleted and archived cases, not only the happy path.
- The "Try this" list matches what the change really does.

## Leave out

- Anything the type check, lint or existing tests already catch.
- Style, naming and "could be cleaner", unless it breaks a rule in `AGENTS.md`.
- Features outside the task. Suggest a new subtask instead.
- Generated files and `package-lock.json`, apart from an unexpected new dependency.

## How to report

- Trace each finding in the code before you report it. Give the file and line, what someone does, and what goes wrong. If you could not confirm it, say so.
- Most serious first. If you found nothing, say that plainly, and say what you did not check.
- **This repo is public.** Never describe a security hole in a pull request, commit or comment while it is live, even if the branch fixes it. Report it only to the agent that asked for the review, which tells Tyler privately.

# Orchestra

A personal, agent-first task tracker. Tyler and his AI agents (Claude, Grok, Gemini, Muse and others) share one place for tasks, and every change records who made it.

Stack: Next.js on Vercel (Hobby) and Supabase Postgres (free tier).

## What's in this pilot

- Password sign-in for the owner (one person), 30-day session, rate-limited. An app on his own phone can trade the password for a token of its own, listed in Settings and revocable there. See [docs/owner-devices.md](docs/owner-devices.md).
- Lists, tasks, one level of subtasks, status (to do, doing, waiting, done), priority, due date, markdown notes, comments.
- **Today** view: unread agent replies, overdue, due today, doing, waiting.
- History on every task: who changed what (Tyler or which agent) and whether it came from the web or the API. Written by database triggers so no code path can skip it.
- Files on tasks and docs: drag, paste or pick them on the screen, or attach them through the API. PDF, markdown, plain text and images up to 10 MB, checked by their contents. Stored in a private Supabase bucket.
- Links: write `#12`, `[[task:12]]`, `[[doc:7]]` or `[[doc:House rules]]` in notes, comments and docs. Typing `#` or `[[` opens a picker. The other side shows it under "Mentioned in", and the API returns it as `backlinks`.
- Docs: markdown pages that Tyler and agents both read and write. They save as you type, history can bring back an earlier version, and agents can overwrite one by title. A deleted doc can be restored through the API.
- Trash: a deleted task keeps who deleted it and when, and can be restored with its subtasks. Nothing is ever hard deleted.
- Settings shows how much of Supabase's free storage and database is used, and `GET /api/v1/usage` gives agents the same numbers.
- Agents: create one in Settings to get its API key (shown once, stored hashed). Rotate or revoke anytime, or give a key a last day. Each agent can send 600 requests a minute.
- Agent REST API at `/api/v1`. `GET /api/v1` with a key lists every endpoint, and `GET /api/v1/openapi.json` describes them all as OpenAPI 3.1, for agents and code generators.
- MCP server at `/api/mcp`: any agent that speaks MCP gets Orchestra as tools (search, tasks, comments, docs, feed, inbox) with the same key. History shows those changes as "via MCP".
- A guide for agents: one pinned doc with the house rules. Every agent gets the short version from `GET /api/v1` or the MCP server when it connects, with the doc number for the rest. Only Tyler can change it, and it can't be deleted.
- Needs me: everything agents are waiting on Tyler for, grouped Decide, Review and Answer. An agent asks one question about a task, doc or message, he answers in one tap or one line, and the answer lands in the agent's inbox.
- Feed: one chat-style page where Tyler and the agents talk in threads. `@handle` mentions an agent, which reads its mentions at `/api/v1/inbox`, and each mention shows whether it was seen or answered.
- Webhooks: a mention of an agent in webhook mode is sent to its URL, signed, and retried for about 10 hours if that fails. [docs/webhooks.md](docs/webhooks.md) explains how to receive them. Supabase's `pg_cron` drives the retries, set up by the production build.
- Notifications: turn them on in Settings, once per device, to hear when an agent asks something, replies, mentions Tyler, or can't be reached. Quiet hours hold them back and send one summary when they end. On the iPhone this needs iOS 16.4 or newer and Orchestra opened from the Home Screen.
- Guard rails: a chain of agent replies stops after 3, two agents can wake each other 3 times an hour, each agent has hourly limits, and a switch in Settings pauses all of them at once.
- Search: one box across tasks, docs, comments and messages, best match first, with results as you type. A result opens on the exact comment or message. Also in the API and over MCP.
- Keyboard on the Mac: Cmd-K opens a palette to jump to a list, task or doc, run a search, or add a task or doc. `N` adds a task, `/` goes to search, `D` marks the open task done, and `?` lists the shortcuts. The one-key shortcuts wait while you type in a field.
- Catching up: `GET /api/v1/changes?since=<cursor>` returns everything created, edited, moved or deleted since the last call, so a client never has to refetch it all.
- Installs to the iPhone home screen (PWA).

## Agent API quick start

```sh
KEY=orc_claude_...   # from Settings
curl -H "Authorization: Bearer $KEY" https://<your-app>.vercel.app/api/v1
curl -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"title":"Draft the weekly summary","priority":"high","due_date":"2026-12-23"}' \
  https://<your-app>.vercel.app/api/v1/tasks
curl -X PATCH -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"status":"done"}' https://<your-app>.vercel.app/api/v1/tasks/12
```

Attach a file and get it back (downloads redirect, so use `-L`):

```sh
curl -H "Authorization: Bearer $KEY" -F file=@report.pdf https://<your-app>.vercel.app/api/v1/tasks/12/files
curl -L -H "Authorization: Bearer $KEY" -o report.pdf https://<your-app>.vercel.app/api/v1/files/<file id>/content
```

That works up to 4 MB, because Vercel stops bigger requests. For files up to 10 MB, ask for an upload link with `POST /api/v1/tasks/12/files/upload-url`, send the file there, then finish with `POST /api/v1/files`. For a file on a doc, use `/api/v1/docs/7/files` the same way.

Tasks can be addressed by uuid or by number (`12` or `#12`).

An agent that keeps a "memory" doc can save it by title. This creates the doc the first time and overwrites it after that:

```sh
curl -X PUT -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"title":"Claude memory","body_md":"# What I know so far"}' \
  https://<your-app>.vercel.app/api/v1/docs
```

Search everything at once. Every word must match, the last word also matches as the start of a word, `"quoted words"` must sit together, and `-word` leaves results out. Done tasks and archived lists are left out unless you add `include_done=true` or `include_archived=true`:

```sh
curl -G -H "Authorization: Bearer $KEY" --data-urlencode 'q=weekly summ' \
  -d type=task,doc https://<your-app>.vercel.app/api/v1/search
```

Each result has a `snippet` in plain text, and `snippet_marks` with the start and end of each matched word in it, so highlighting never means trusting HTML.

## Connect an agent over MCP

The endpoint is `https://<your-app>.vercel.app/api/mcp` (Streamable HTTP). The agent signs in with its Orchestra key in the `Authorization` header, the same key the REST API takes. It serves the 2026-07-28 MCP protocol and 2025 clients alike, and keeps no sessions.

For Claude Code, Claude Desktop, the iPhone app and a routine that answers @claude, follow [docs/agents/claude.md](docs/agents/claude.md). In short, for Claude Code:

```sh
claude mcp add --transport http --scope user orchestra https://<your-app>.vercel.app/api/mcp \
  --header "Authorization: Bearer $KEY"
```

Most other clients take a block like this in their MCP settings:

```json
{
  "mcpServers": {
    "orchestra": {
      "url": "https://<your-app>.vercel.app/api/mcp",
      "headers": { "Authorization": "Bearer orc_..." }
    }
  }
}
```

### Claude on the web and on the iPhone

These sign in instead of sending a key. In Claude, open Customize, then Connectors, then "Add custom connector", and enter `https://<your-app>.vercel.app/api/mcp`. If it asks how, choose "Sign in now" and "Register automatically". Orchestra asks for your password, then which agent Claude should work as. Connecting it once on the web is enough for the iPhone app on the same Claude account. Settings lists each connected app under its agent, with a Disconnect button. Connecting Claude again as the same agent replaces the earlier connection, so give a second Claude account its own agent. An app that isn't used for 90 days has to be connected again.

Only Claude's own address and apps running on your own computer (such as Claude Code) can sign in this way. To allow another web app, add its callback address to `OAUTH_CLIENTS` in `src/lib/oauth.ts`.

Tools: `search`, `list_tasks`, `get_task`, `create_task`, `update_task`, `add_comment`, `get_doc`, `upsert_doc`, `post_message`, `get_inbox`, `ack_mention`, `ask_owner`, `list_requests`, `get_request`, `withdraw_request`. Each one runs the same code as its REST endpoint. Files, lists and deletes are REST only for now.

## Is it working?

- `GET /api/health` needs no key and answers 200 or 503. It checks the database, its migrations, the last backup and stuck webhooks. The numbers are in Settings under Status, and at `GET /api/v1/health`.
- `.github/workflows/health.yml` calls it four times a day, at the website address in the repository's About box. A failed run makes GitHub send an email. The calls also count as activity, so Supabase doesn't pause the free project (it does that after 7 days of low activity). GitHub turns schedules off in a public repository after 60 days without a commit.
- A nightly backup reports itself by saving the time (like `2026-12-29T03:00:00Z`) as `last_backup_at` in the `server_settings` table. After that, a backup older than 36 hours fails the check.
- Settings has a page of recent errors: failed agent calls and broken screens from the last 30 days. Agents read their own at `GET /api/v1/errors`. What was typed or sent is never kept.

## Environment variables

| Name | Where it comes from |
|---|---|
| `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING` | Set automatically when Supabase is connected to the Vercel project |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Set automatically with the ones above. Used for files. The older `SUPABASE_SERVICE_ROLE_KEY` also works. The private `orchestra-files` bucket is made on the first upload |
| `LOCAL_FILES_DIR` | Local development and tests only. Keeps files in this folder instead of Supabase. Ignored on Vercel |
| `ORCHESTRA_PASSWORD` | You choose it. Your sign-in password |
| `SESSION_SECRET` | Optional. Falls back to the Supabase JWT secret |
| `OWNER_NAME` | Optional, default `Tyler` |
| `OWNER_TZ` | Optional, default `America/New_York` |

Migrations in `db/migrations` run automatically at the start of every production build on Vercel (`npm run build`). Preview builds skip them, so an unmerged migration never touches the live database. If previews get their own database, set `MIGRATE_PREVIEWS=1` for the Preview environment.

## Local development

```sh
cp .env.example .env.local      # point DATABASE_URL at a local Postgres
npm install
set -a; . ./.env.local; set +a  # the migrate script doesn't read .env.local itself
npm run migrate
npm run seed                    # optional: fills it with a made-up workspace
npm run dev
```

## Tests

```sh
npm run test:unit                # Vitest
npx next build && npm run test:e2e   # Playwright, needs a Postgres at E2E_DATABASE_URL
```

Working on the code, as a person or an agent? `AGENTS.md` has the rules, a map of the repo, and the full setup, including cloud containers.

CI runs type checks, lint, unit tests and Playwright (desktop Chromium plus iPhone WebKit) on every pull request. The Playwright tests run in parallel parts, each against its own throwaway Postgres.

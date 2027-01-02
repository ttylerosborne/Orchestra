<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# Orchestra rules

Orchestra is Tyler's personal, agent-first tracker. Tyler and his agents share tasks, and every change records who made it. The build plan is the "Orchestra" list in Tyler's ClickUp. If you can reach it, read its "START HERE" task first. These rules match it, and they are enough on their own if you can't.

## Picking up work

- Claim the task first: comment "Claiming, <agent name>", then set it to working. One agent per task. If it is already working, pick another. Don't start a task whose "Needs" are not merged.
- Branch `task/<code>-<short-name>`, for example `task/p3-1-docs-api`. If your environment only lets you push to a branch it gave you, use that one and put the task code in the pull request title.
- One task, one pull request. Keep it small and stay inside the task. If you find more work, add it to the plan as a new subtask instead of widening your pull request.
- Tasks under "PX Ideas" are not approved. Don't build them.
- Start the pull request body from `.github/pull_request_template.md`. GitHub doesn't fill it in when you open one through the API, so copy it yourself.
- End the pull request body with a "Try this" checklist that Tyler can run on the Mac and on the iPhone.
- When the pull request is open, put its link at the top of the task description and set the task to in review. Close the task when it merges.

## Writing code

- **Data layer only.** All database access goes through `src/lib/repo`. Pages, server actions and API routes never run SQL. Import from `@/lib/repo`, not from the files inside it.
- **One file per area.** A new area (docs, files, messages) gets its own file in `src/lib/repo` and in `src/lib/schemas`, plus a line in each `index.ts`. Don't add it to an existing area's file.
- **Every page calls `requireOwner()` first**, before it loads anything. The layout's check doesn't run when you move between pages, and the proxy can't see "Sign out everywhere". A unit test fails if a page forgets.
- **Send the browser little.** Everything a page gives to a `"use client"` component is sent with the page, so pass only what it shows. Those components take fixed values such as `STATUS_LABEL` from `src/lib/choices.ts`, because importing a value from `@/lib/schemas` adds Zod to the page.
- **Actor and `via` on every write.** A function that writes user data takes the `Actor` and a `Via` (`web`, `api`, `mcp` or `system`), sets `updated_by` (or `author_id`), and runs inside `tx(via, ...)`.
- **History comes from database triggers.** Every new table that holds user data needs a `log_activity('<entity>')` trigger in its migration. See the end of `db/migrations/001_init.sql`. Test updates as well as inserts.
- **New kinds of data join the change feed.** `GET /api/v1/changes` is how agents and the iPhone app keep up. Add the new history entity to `CHANGE_TYPES` in `src/lib/schemas/changes.ts` and follow the type errors. A unit test fails if you forget. Write through `tx()`, which the feed relies on to not miss anything.
- **Lock new tables down.** Supabase exposes the public schema, so every new table also needs `enable row level security`.
- **Migrations** are new files in `db/migrations` with the next free number (`004_links.sql`). Never edit a merged one. If another migration merged first, renumber yours when you rebase. They run by themselves in the production build after a merge, so they must be safe on live data. Preview builds skip them, so a preview of a pull request with a migration may not work until it merges. Rely on e2e for those.
- **API parity.** Anything the web can do, the API must do too, except what only Tyler may do: signing in, managing agent keys, connecting and disconnecting apps, and how agents get triggered (mode, webhook, limits and pausing), marking agent replies as read, answering the questions agents ask, changing the guide for agents, and his devices, their sign-in and notification settings. Never put those behind an agent key. If you add a screen action, add or extend the endpoint under `/api/v1` and its line in `src/app/api/v1/route.ts` and its description in `src/lib/openapi`, which `GET /api/v1/openapi.json` is built from. A unit test fails if a route isn't described. Put query and body schemas in `src/lib/schemas`, so the route and the description share them. Tyler will ship an iPhone app on this API.
- **Lists come in pages.** An endpoint that returns a list takes `limit` and `cursor` and returns `next_cursor`. Use `paging()` from `src/lib/schemas/paging.ts` and `fetchPage()` from `src/lib/repo/page.ts`, with an order that ends in a unique column. A new server action also goes in the table in `tests/unit/api-parity.test.ts`, next to its endpoint.
- **MCP follows REST.** The MCP tools in `src/lib/mcp/tools.ts` call the same data layer functions with the same Zod schemas as the REST endpoints they name in `rest`, with `via` set to `mcp`. When you add a REST endpoint, give it a tool or add it to `REST_ONLY` in `tests/e2e/mcp.spec.ts`. That test fails until you choose.
- **Agents ask Tyler with a request.** `POST /api/v1/requests` or the `ask_owner` tool is the only way to ask him for a decision, a review or an answer. Don't build a second one.
- **No hard deletes** of user data. Soft delete, cancel or archive.
- **No secrets** in the repo, tests, logs or pull requests. This repo is public.
- **No Setlan data.** Setlan payroll, employee and customer data is out of scope.
- **No em dashes** in anything you write: UI text, docs, comments, commits, pull requests. Use commas, parentheses or a new sentence. (The generated Next.js blocks above are the exception. Leave them as they are.)

## Tests are part of the task

Tyler is a QA engineer and reads the tests. Never skip, disable or loosen one to get green.

- Unit tests (Vitest) for logic, in `tests/unit`.
- Playwright e2e for anything on screen, in `tests/e2e`, on desktop Chromium and iPhone WebKit. The iPhone project only runs the files matched by `testMatch` in `playwright.config.ts`, so add yours there.
- Accessibility: `tests/e2e/accessibility.spec.ts` runs axe on every page, and fails until a new page is in its `SCREENS` list. Fix what it finds, don't add an exception.
- Speed: `tests/e2e/speed.spec.ts` holds Today, a list and a task page to a budget, on a slow phone with 100 times the demo history. If you go over, send less to the browser before you think of raising a number.
- API contract tests for every endpoint: valid key, revoked key, no key, 404, bad input, the described response, and the right actor in history. Add one entry to `tests/e2e/contract/cases.ts` and `tests/e2e/api-contract.spec.ts` does the rest. Behavior only that endpoint has goes in its area's own spec.
- API errors are always `{ error: { code, message } }`: 400 for bad input, 401 for a bad key, 404 for something missing. Never a 500 for something the caller sent.

## Review before merge

Every pull request gets an independent review before Tyler is asked to merge it. Tyler tries the feature and decides. He should not have to find bugs by reading the code.

1. **Finish first.** The task is done, the checks under "Running it" pass, and you have read your own full diff once.
2. **Get fresh eyes.** The review comes from an agent that did not write the change. In Claude Code, run `/code-review <level> <pull request number>`. It hunts for bugs with separate reviewers, and follows `REVIEW.md` if your session started inside this repo. If the result says `REVIEW.md` wasn't followed (always the case in a project thread), also start one fresh subagent. Give it the pull request number and the path to `REVIEW.md` (merge main first if your branch doesn't have the file), and ask it to review against that list, report only and change nothing. With another agent, open a new session and give it the same two things. Never pass on your own reasoning, and don't use `--comment`, which posts findings on this public repo.
   - `medium` for most changes.
   - `high` when the change touches sign-in, sessions, agent keys, a migration, deleting or restoring, file access, or anything that sends data out.
   - Skip it only for a change to words in docs or comments, and say so in the Review section. Changes to these rules, `REVIEW.md` or CI still get one.
3. **Answer every finding.** Check it against the code. If it is real, fix it, and add a test that fails without the fix where one makes sense. If it is not, or it belongs to another task, write one line saying why. Don't drop one silently.
4. **Review again only if needed.** If the fixes changed behavior beyond the findings, or new work was pushed, review the new commits. Merging main in without conflicts doesn't need a new review, but check again for a reused migration number and for guesses about work that has since merged, because git doesn't flag those. If the second round still finds important problems, stop and tell Tyler what keeps breaking.
5. **Write it down.** Fill in the Review section of the pull request description: the commit reviewed, who reviewed it, what was fixed, what was left and why. A security hole that is on main stays off GitHub until the fix is merged and deployed, even if your branch fixes it: tell Tyler privately, and keep the description, commits and test names neutral ("tightens a check").
6. **Then ask Tyler to merge.** CI must be green on the latest commit. Say in one line what the review found. Only Tyler approves a merge.

## Where things live

| What | Where |
|---|---|
| Screens (server components) | `src/app/(app)`, sign-in in `src/app/login` |
| Server actions, used by the screens | `src/app/actions.ts` |
| Agent REST API | `src/app/api/v1`, wrapped by `withAgent` in `src/lib/api.ts` |
| API description (OpenAPI), one file per area | `src/lib/openapi` |
| MCP endpoint for agents, and its tools | `src/app/api/mcp`, `src/lib/mcp/tools.ts` |
| Sign-in for apps such as Claude (OAuth): rules and allowed apps, then codes and tokens | `src/lib/oauth.ts`, `src/lib/repo/oauth.ts`, `src/app/oauth/authorize` |
| Data layer, one file per area | `src/lib/repo` |
| Fixed sets of values and their names, safe to use in the browser | `src/lib/choices.ts` |
| Input validation (Zod), one file per area | `src/lib/schemas` |
| File bytes: Supabase Storage, or a folder locally | `src/lib/storage`, type checks in `src/lib/file-types.ts` |
| Database connection, `tx` and `Via` | `src/lib/db.ts` |
| Owner sign-in and sessions | `src/lib/auth.ts`, `src/lib/session.ts`, `src/proxy.ts` |
| Shared UI | `src/components` |
| Questions agents ask Tyler ("Needs me") | `src/lib/repo/requests.ts`, `src/components/RequestCard.tsx` |
| The guide every agent gets when it connects (the live text is a doc) | `src/lib/guide.ts`, `src/lib/repo/guide.ts` |
| Agent guard rails: hop limit, hourly limits, pause switch | `src/lib/repo/guards.ts` |
| Per-agent trigger settings and the webhook test | `src/lib/repo/agent-triggers.ts` |
| Sign out everywhere (the stored cut-off) | `src/lib/repo/sessions.ts`, checked by `requireOwner` in every page |
| Tyler's own devices that sign in with a token (the iPhone app) | `src/lib/repo/devices.ts`, `src/app/api/device`, [docs/owner-devices.md](docs/owner-devices.md) |
| Agent keys: history and end dates, and the request limit | `src/lib/repo/actors.ts`, `src/lib/repo/request-limit.ts` |
| Nightly cleanup of unfinished uploads (noted in `pending_uploads`) | `removeUnfinishedUploads` in `src/lib/repo/files.ts`, `src/app/api/cron/uploads` |
| Claude routines: starting one for a mention, and the instructions Tyler pastes into it | `src/lib/routine-send.ts`, `src/lib/routine-prompt.ts`, steps in `docs/agents/claude.md` |
| Webhooks: signing, sending, queue and retries | `src/lib/webhook-signature.ts`, `src/lib/webhook-send.ts`, `src/lib/repo/webhooks.ts`, `scripts/schedule.mjs` |
| Requests from the server to an address someone entered: public internet only, no redirects. Use it instead of `fetch` for those | `src/lib/outgoing.ts`, `src/lib/public-url.ts` |
| Notifications on Tyler's devices: wording and quiet hours, one sender per kind of device, queue and settings | `src/lib/notifications.ts`, `src/lib/push-send.ts`, `src/lib/repo/notifications.ts`, `public/sw.js` |
| Keeping a device's notifications on when its browser drops them | `src/lib/push-browser.ts`, `src/components/KeepNotifications.tsx`, `src/app/(app)/push` |
| Health check: what is measured, and who calls it | `src/lib/health.ts`, `src/lib/repo/health.ts`, `.github/workflows/health.yml` |
| Error log, and what is taken out before it is kept | `src/lib/failure.ts`, `src/lib/repo/error-log.ts`, `src/instrumentation.ts` |
| Demo data (`npm run seed`): invented content only, and add yours when you build a new kind of data | `scripts/seed/data.ts` |
| ClickUp import (`npm run import:clickup`): reading the backup, converting, deciding, and writing | `scripts/import`, `src/lib/repo/import.ts`, rules in `docs/import/mapping.md` |
| Migrations and their runner | `db/migrations`, `scripts/migrate.mjs` |
| Tests | `tests/unit`, `tests/e2e` |
| iPhone app (Capacitor), a package of its own, with its own tests | `ios`, explained in `ios/README.md`, run by `.github/workflows/ios.yml` |

## Running it

You need Node 22 and a plain Postgres (16 or newer) on port 5432, user and password both `postgres`. No Docker or Supabase CLI.

In a Claude cloud container, Postgres is installed but stopped. As root:

```sh
pg_ctlcluster 16 main start
su postgres -c "psql -c \"alter user postgres password 'postgres'\""
```

Then, anywhere:

```sh
export PGPASSWORD=postgres
createdb -h localhost -U postgres orchestra_dev    # for npm run dev
createdb -h localhost -U postgres orchestra_test   # for e2e, WIPED on every run

npm ci
cp .env.example .env.local
set -a; . ./.env.local; set +a   # the migrate script doesn't read .env.local itself
npm run migrate
npm run seed                     # optional: a made-up workspace to look at instead of empty screens
npm run dev                      # http://localhost:3000, password is in .env.local
```

Before you push, run what CI runs:

```sh
npm run typecheck
npm run lint
npm run test:unit
npx next build        # e2e tests the last build, so rebuild after every change
npx playwright test
```

- `npm run seed` only works on a database on this computer, and refuses one that is already in use unless you add `-- --force`, which adds the demo data next to what is there (stop `npm run dev` first). To start over, drop the database and create it again.
- `npm run build` also runs migrations on whatever database is configured. Use `npx next build` for tests.
- First time on your own machine: `npx playwright install chromium webkit`.
- In a Claude cloud container, don't install browsers. Run `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium E2E_SKIP_WEBKIT=1 npx playwright test`. WebKit isn't available there, so CI covers the iPhone tests. Check that CI is green before you call the task done.
- `E2E_DATABASE_URL` and `E2E_PORT` change the test database and port (default 3100). Never point `E2E_DATABASE_URL` at a database you want to keep. Outside CI, Playwright reuses a server already on that port, so stop old ones first.

# Connect Claude to Orchestra

Three parts. Part 1 gives Claude Code on the Mac access, part 2 gives it to the Claude apps, and part 3 makes Claude answer when you write `@claude` in the feed. Part 3 needs part 2.

Everything runs on your Claude plan. Nothing here needs an API account or separate billing.

`<your-app>` below is your Orchestra address. Orchestra's own Settings page fills it in for you.

## Before you start: get the key

1. In Orchestra, open Settings. If there is no agent with the handle `claude`, add one (name Claude, handle `claude`).
2. If it exists and you don't have its key, press "New key". The old key stops working right away, everywhere it was used.
3. Save the key in your password manager. It is shown once, and part 1 uses it. Part 2 signs in with your Orchestra password instead.
4. Open "Connect Claude with this key" under the key. It has the command for part 1 and the address for part 2.

## 1. Claude Code on the Mac

1. Copy the command from Settings and run it in Terminal. It looks like this:

   ```sh
   claude mcp add --transport http --scope user orchestra https://<your-app>/api/mcp --header "Authorization: Bearer orc_claude_..."
   ```

   `--scope user` makes it work in every folder. The key is kept in `~/.claude.json` on your Mac, and the command stays in your Terminal history.
2. Check it: `claude mcp get orchestra` should say it is connected.
3. Start a new `claude` session and ask: "List my Orchestra tasks due today."

To use a new key later, copy the command that comes with it. It removes the old connection first, and says so if there was none.

## 2. Claude Desktop, the web and the iPhone app

These share one list of connectors, so you do this once, in a browser.

1. Open [claude.ai/customize/connectors](https://claude.ai/customize/connectors) and add a custom connector.
2. Name it `Orchestra`. The address is `https://<your-app>/api/mcp`, with no slash at the end.
3. If the window asks about authentication, choose **Sign in now**, and **Register automatically** for the OAuth client.
4. Add it and press Connect. Enter your Orchestra password if it asks, pick the agent `claude`, and press Connect again.
5. In a new chat, turn Orchestra on under the + button and ask: "List my Orchestra tasks due today."

Settings shows the connection under the agent, with a Disconnect button. A new key doesn't affect it. After 90 days without use, connect it again.

Some accounts can send a key instead: choose **No sign-in**, open **Request headers**, pick `authorization` and enter `Bearer `, a space, and the key. That can't be changed later, so after a new key you remove the connector and add it again.

## 3. Answer @claude in the feed

A routine is a saved set of instructions that Claude runs in the cloud. Orchestra starts it each time someone mentions `@claude`.

Make the routine:

1. In Orchestra's Settings, under Claude, open "How it gets triggered" and choose **Claude routine**. Open "Instructions for the routine" and press "Copy instructions".
2. In a browser, open [claude.ai/code/routines](https://claude.ai/code/routines) and make a new one. If it asks, choose Cloud and "Set up manually".
3. Name it `Orchestra mentions` and paste the instructions as the prompt.
4. For the trigger, choose **API**.
5. For the repository, choose `orchestra`. Claude gets a copy of the code, and the instructions tell it to leave the code alone unless you ask.
6. Under Connectors, keep **Orchestra** and remove all the others. A run can use every connector you leave on, and nobody is watching it.
7. Create it. Copy the token right away, because it is shown once. Then copy the Fire URL: open the routine, choose Edit, and look at the API trigger.

Connect it:

8. Back in Orchestra's Settings, paste the Fire URL and the token, and press "Save trigger".
9. Press "Start a test run". It should say that the run started. Open the run, and check that it says it was a test and stops.
10. In the feed, write `@claude what is due today?`. The mention goes from sent to seen to replied, usually within a few minutes.

## When something is wrong

- **The mention says failed.** Tap it for the reason. If the token, the address or the routine itself is the problem, Orchestra does not try again: fix it, then mention Claude again. Limits and outages are retried after 1 minute, 5 minutes, 30 minutes, 2 hours and 8 hours.
- **The mention stays on sent or seen.** The run started but didn't finish the job. In Settings, press "Open that run" under Claude. If it is waiting for permission to use an Orchestra tool, allow it there. After you fix the cause, mention Claude again.
- **The run says the Orchestra tools are missing.** The connector isn't on the routine, or it was disconnected, or it sends a key that was replaced. Do part 2 again, then edit the routine and add the connector.
- **You pressed Pause just after mentioning Claude.** A run that was already starting sees the pause and stops, and resuming doesn't start it again. Mention Claude again.
- **Stop it.** Press Pause next to Claude in Settings, or switch the routine off at claude.ai.

## Good to know

- Each mention is one run, and each run uses your plan like a normal session does. Claude allows 30 starts an hour for one routine. If your plan's limit is reached, runs wait or fail until it resets. They only cost extra if you turned on usage credits.
- Orchestra sends the routine only the ids of the mention, never its text. The routine reads the text from Orchestra with Claude's own sign-in. So a leaked token can start a run, but can't tell it what to do.
- A routine can't tell that a start was repeated. If Claude's answer is slow and Orchestra tries again, only the first run to mark the mention seen works on it, and the other stops.
- Routines are a preview at Anthropic, and this follows [their API](https://platform.claude.com/docs/en/api/claude-code/routines-fire) as of December 2026.
- If the instructions in Settings change after an update, paste them into the routine again.

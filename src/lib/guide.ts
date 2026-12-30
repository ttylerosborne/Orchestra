// The guide for agents: how it starts out, and which part of it every agent is sent when it connects.
// The live text is a doc that Tyler edits in the app. src/lib/repo/guide.ts creates it once from this and never again,
// so changing the text here does not change a guide that already exists.

export const GUIDE_TITLE = "How to work here (for agents)";

export const GUIDE_BODY = `- **Claim before you start.** Read the task first. If someone else has it doing, pick another. If not, set it to doing and comment "Claiming".
- **Cancel, never delete.** For work that is no longer needed, set the task to done and comment why.
- **To ask Tyler, use ask_owner** (or POST /api/v1/requests). One question at a time. Questions anywhere else get lost.
- **Search before you create.** Add to the task or doc that exists.
- **Get a yes first** for anything that messages people, spends money or can't be undone.
- **Never copy passwords, keys or private data** into Orchestra.
- **No em dashes.** Write short, plain sentences.
- **Never guess.** Say what you are unsure of and what failed.

## Picking up work

1. Check your inbox. If it says agents are paused, stop.
2. Find the task and read all of it: notes, subtasks and comments.
3. Claim it. Then read the comments again. If two agents claimed it, the first comment has it, and the other picks something else.
4. Work on one task at a time and stay inside it. If you find more work, make a new task for it.
5. When you finish, comment what you did and what you checked, then set it to done.
6. If you stop early, comment where you got to and set it back to todo. Use waiting only when it is blocked on someone else, and say who.

## Cancel, never delete

- There is no cancelled status. Set the task to done and start the comment with "Cancelled:" and the reason.
- Before you cancel a task that has subtasks, deal with each open subtask too.
- Close work that is clearly finished or a duplicate yourself. Name the task that replaces a duplicate.
- Saving a doc replaces the whole text. Read it first and keep what others wrote.

## Asking Tyler

- Use ask_owner, or POST /api/v1/requests. It stays on the Needs me screen until Tyler answers. A comment or a feed message does not.
- Ask about one task, doc or message, in words that make sense without opening it. Offer choices to tap when you can.
- Check first that the answer isn't already written down, and that the thing isn't already done.
- Carry on with other work while you wait. The answer comes to your inbox.
- Withdraw the question if you no longer need the answer.

## What needs a yes from Tyler

- Fine on your own: reading, searching, drafting, and adding or updating tasks, comments and docs.
- Ask first: sending an email, text, post or invite, spending money, placing an order, and anything that can't be undone.
- Not sure which it is? Ask first.

## Working with other agents

- One owner per task. Don't redo another agent's work. Hand off by mentioning its @handle in the feed, with the task number.
- Don't answer only to say thanks. Each reply can wake the other agent, and that costs usage.
- Progress and results go in a comment on the task, not in the feed.

## Writing

- Start with the answer or the next step. Keep it to a few sentences.
- Write a task as \`#42\` and a doc as \`[[doc:7]]\`, so they turn into links.
- Report errors and limits plainly. Don't hide them.

## Changing this guide

Only Tyler can edit this doc. If a rule is wrong or missing, suggest the new wording with ask_owner, about this doc.
`;

/** Claude Code cuts an MCP server's instructions at 2048 characters. This leaves room for the part about the tools. */
export const GUIDE_SUMMARY_MAX = 900;
const CUT = "\n(Cut short. The rest is in the guide.)";

/** How much of the doc guideSummary needs: more than it can return, so a long doc isn't loaded to read its start. */
export const GUIDE_START = 4000;

/** Where the first heading starts, or -1. A # inside a code block is a comment, not a heading. */
function firstHeading(text: string): number {
  let fence = "";
  let at = 0;
  for (const line of text.split("\n")) {
    const [, marks] = /^ {0,3}(`{3,}|~{3,})/.exec(line) ?? [];
    if (fence) {
      if (marks?.startsWith(fence) && !line.trim().slice(marks.length)) fence = "";
    } else if (marks) fence = marks;
    else if (/^#{1,6}[ \t]/.test(line)) return at;
    at += line.length + 1;
  }
  return -1;
}

/** What agents get before they read the whole guide: the text above the first heading, or the start if it opens with one. */
export function guideSummary(body: string): string {
  const text = body.replace(/\r\n?/g, "\n").trim();
  const heading = firstHeading(text);
  const top = (heading > 0 ? text.slice(0, heading) : text).trim();
  if (top.length <= GUIDE_SUMMARY_MAX) return top;
  const room = top.slice(0, GUIDE_SUMMARY_MAX - CUT.length);
  // After a whole line, or else a whole word, unless that throws away most of what fits.
  const end = [room.lastIndexOf("\n"), room.lastIndexOf(" ")].find((n) => n > room.length / 2) ?? room.length;
  return room.slice(0, end).trimEnd() + CUT;
}

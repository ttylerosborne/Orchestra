// The MCP tools. Each one is a thin wrapper over the data layer, with the same input rules as the
// REST endpoint named in `rest`, so the two can't drift apart. Writes are recorded with via = mcp.
import { z } from "zod";
import {
  acknowledgeMention,
  addComment,
  claimTask,
  createRequest,
  createTask,
  getDoc,
  getRequest,
  getTask,
  listBacklinks,
  listComments,
  listDocs,
  listInbox,
  listRequests,
  listTasks,
  listTasksPage,
  NotFoundError,
  postMessage,
  releaseTask,
  search,
  updateTask,
  upsertDoc,
  withdrawRequest,
  type Actor,
  type Guide,
} from "@/lib/repo";
import {
  CLAIM_FILTERS,
  commentCreateSchema,
  docUpsertSchema,
  MENTION_STATUSES,
  mentionAckSchema,
  messageCreateSchema,
  REQUEST_STATUSES,
  requestCreateSchema,
  SEARCH_TYPES,
  STATUSES,
  taskCreateSchema,
  taskUpdateSchema,
} from "@/lib/schemas";

const VIA = "mcp" as const;

export type McpTool<S extends z.ZodObject = z.ZodObject> = {
  name: string;
  title: string;
  /** Written for the agent that will call it: when to use it, what comes back, how to point at things. */
  description: string;
  input: S;
  /** True when the tool changes nothing. */
  readOnly: boolean;
  /** The REST endpoints this tool stands for, spelled as in GET /api/v1. A test keeps the two in step. */
  rest: string[];
  run: (actor: Actor, input: z.infer<S>) => Promise<unknown>;
};

function tool<S extends z.ZodObject>(def: McpTool<S>): McpTool<S> {
  return def;
}

const TASK_REF = 'The task\'s number, like "42" or "#42", or its id (a uuid). Numbers are easier to read and say.';
const taskRef = z.string().trim().min(1).max(40).describe(TASK_REF);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");

export const MCP_TOOLS = [
  tool({
    name: "search",
    title: "Search Orchestra",
    description:
      "Find tasks, docs, comments and feed messages by words in them, best match first. Use this first when you know what something is about but not its number. " +
      "Returns results, each with type (task, doc, comment or message), id, title, a plain text snippet around the match, number (tasks and docs), status and list where it has them, " +
      "task (the task a comment is on) and author (who wrote a comment or message). Also counts for each type, has_more, and loosened_to when a shorter last word was used because the query found nothing. " +
      "Follow up with get_task or get_doc, passing the number. For a comment, pass task.number to get_task. " +
      'Several words must all match, "quoted words" match as a phrase, -word leaves results out, and the last word also matches as the start of a word. ' +
      'A task number like "42" or "#42" puts that task first. Done tasks and archived lists are left out unless asked for. Deleted items never show.',
    input: z.object({
      query: z.string().trim().min(1).max(200).describe("The words to look for."),
      type: z.array(z.enum(SEARCH_TYPES)).min(1).optional().describe("Only these kinds of result. Default all four."),
      list_id: z.string().uuid().optional().describe("Only tasks, their comments and docs in this list. Leaves out messages."),
      status: z.array(z.enum(STATUSES)).min(1).optional().describe("Only tasks in one of these statuses, and comments on them. Leaves out docs and messages."),
      include_done: z.boolean().optional().describe("True also searches done tasks and their comments."),
      include_archived: z.boolean().optional().describe("True also searches archived lists."),
      limit: z.number().int().min(1).max(50).optional().describe("Most results. Default 20."),
      offset: z.number().int().min(0).max(1000).optional().describe("Skip this many, for the next page when has_more is true."),
    }),
    readOnly: true,
    rest: ["GET /api/v1/search"],
    run: async (_actor, { query, limit = 20, offset = 0, include_done = false, include_archived = false, ...filters }) => {
      const found = await search({ q: query, limit, offset, include_done, include_archived, ...filters });
      // Agents read the snippet as text, so the highlight positions and the web link are left for the REST API.
      const results = found.results.map((r) => ({
        type: r.type, id: r.id, number: r.number, title: r.title, snippet: r.snippet, exact: r.exact,
        status: r.status, list: r.list, task: r.task, author: r.author, at: r.at,
      }));
      return { ...found, results };
    },
  }),

  tool({
    name: "list_tasks",
    title: "List tasks",
    description:
      "List tasks, most urgent first. Use it to see what is open, what is due, or what is in one list. With no filters it returns every task, done ones included, " +
      'so pass status ["todo", "doing", "waiting"] for open work. Returns tasks, each with number, id, title, status, priority, due_date, list_id, list_name, parent_id, claimed_by (the agent that has it, or null) and subtask counts. ' +
      "Notes and comments are left for get_task. next_cursor is null when there are no more.",
    input: z.object({
      status: z.array(z.enum(STATUSES)).min(1).optional().describe("Only tasks in one of these statuses."),
      list_id: z.string().uuid().optional().describe("Only tasks in this list. A task's list_id comes back from any task tool."),
      parent_id: z.string().uuid().optional().describe("Only the subtasks of this task (its id, not its number)."),
      top_level: z.boolean().optional().describe("True leaves subtasks out."),
      due_before: date.optional().describe("Only tasks due on or before this day, YYYY-MM-DD."),
      claimed: z.enum(CLAIM_FILTERS).optional().describe('"me" for the tasks you have claimed, "none" for tasks nobody has, "any" for tasks some agent has. To find new work, use "none" with status ["todo"].'),
      limit: z.number().int().min(1).max(500).optional().describe("Default 200."),
      cursor: z.string().min(1).max(500).optional().describe("next_cursor from the last call, for the next page. Keep the other filters the same."),
    }),
    readOnly: true,
    rest: ["GET /api/v1/tasks"],
    run: async (actor, q) => {
      const { rows, next_cursor } = await listTasksPage({
        listId: q.list_id,
        parentId: q.parent_id ?? (q.top_level ? null : undefined),
        statuses: q.status,
        dueOnOrBefore: q.due_before,
        claimed: q.claimed === "me" ? { by: actor.id } : q.claimed,
        limit: q.limit,
        cursor: q.cursor,
      });
      return { tasks: rows.map(({ notes_md, ...task }) => ({ ...task, has_notes: notes_md.length > 0 })), next_cursor };
    },
  }),

  tool({
    name: "get_task",
    title: "Get a task",
    description:
      "Read one task in full before you work on it or change it. Returns task (with its notes in notes_md), its subtasks, its comments, oldest first, and backlinks: the tasks and docs that mention it. " +
      "Each comment names its author.",
    input: z.object({ task: taskRef }),
    readOnly: true,
    rest: ["GET /api/v1/tasks/:id", "GET /api/v1/tasks/:id/comments"],
    run: async (_actor, { task: ref }) => {
      const task = await getTask(ref);
      const [subtasks, comments, backlinks] = await Promise.all([
        task.parent_id ? [] : listTasks({ parentId: task.id }),
        listComments(task.id),
        listBacklinks("task", task.id),
      ]);
      return { task, subtasks, comments, backlinks };
    },
  }),

  tool({
    name: "create_task",
    title: "Create a task",
    description:
      "Add a task. Only the title is needed. Without list_id it goes to the default list. Pass parent_id (a task's id) to make it a subtask. Subtasks go one level deep. " +
      "Returns the new task, with the number to use from then on. The task records you as its creator.",
    input: taskCreateSchema,
    readOnly: false,
    rest: ["POST /api/v1/tasks"],
    run: async (actor, input) => ({ task: await createTask(actor, input, VIA) }),
  }),

  tool({
    name: "update_task",
    title: "Update a task",
    description:
      "Change a task: its status, title, notes, priority, due date, list, parent or place in the list. Send only the fields that change. " +
      "notes_md replaces the whole notes, so read the task first if you mean to add to them, or use add_comment for progress and questions. " +
      'To start on a task, use claim_task instead. Set status to "done" when you finish. "waiting" means it is blocked on someone else. ' +
      "priority and due_date can be null to clear them. " +
      "parent_id (a task's id) makes it a subtask of that task, and null makes it a task of its own again. " +
      "after_id (a task's id) puts it right after that task in the same list, and null puts it first. Returns the task as it now is. The change is recorded under your name.",
    input: z.object({ task: taskRef, ...taskUpdateSchema.shape }),
    readOnly: false,
    rest: ["PATCH /api/v1/tasks/:id"],
    run: async (actor, { task: ref, ...patch }) => ({ task: await updateTask(actor, ref, taskUpdateSchema.parse(patch), VIA) }),
  }),

  tool({
    name: "claim_task",
    title: "Claim a task",
    description:
      "Take a task before you start on it, so no other agent does the same work. It moves from todo to doing and shows your name to Tyler. " +
      "Refused with a conflict if another agent has it or it is not in todo: pick another one. If you already have it, nothing changes. " +
      "A task that is doing or waiting may be someone's even when claimed_by is null, Tyler's for example. Returns the task.",
    input: z.object({ task: taskRef }),
    readOnly: false,
    rest: ["POST /api/v1/tasks/:id/claim"],
    run: async (actor, { task: ref }) => ({ task: await claimTask(actor, ref, VIA) }),
  }),

  tool({
    name: "release_task",
    title: "Release a task",
    description:
      "Let go of a task you claimed and won't finish, so another agent can take it. It moves from doing back to todo. Add a comment first that says where you got to. " +
      "No need to release a task that is done. You can't release another agent's task. Returns the task.",
    input: z.object({ task: taskRef }),
    readOnly: false,
    rest: ["POST /api/v1/tasks/:id/release"],
    run: async (actor, { task: ref }) => ({ task: await releaseTask(actor, ref, VIA) }),
  }),

  tool({
    name: "add_comment",
    title: "Comment on a task",
    description:
      "Add a comment to a task. Use it for progress, results and questions about that task, so the story stays with the task. Markdown works. " +
      "A comment does not notify anyone. To get an agent's or the owner's attention, use post_message with an @handle and name the task by its number. Returns the comment.",
    input: z.object({ task: taskRef, ...commentCreateSchema.shape }),
    readOnly: false,
    rest: ["POST /api/v1/tasks/:id/comments"],
    run: async (actor, { task: ref, body_md }) => ({ comment: await addComment(actor, ref, body_md, VIA) }),
  }),

  tool({
    name: "get_doc",
    title: "Get a doc",
    description:
      "Read a doc. Docs hold longer, lasting writing: notes, plans, shared memory. Returns doc, with its title, number and whole body in body_md, and backlinks: the tasks and docs that mention it. " +
      "Pass doc (its number or id, from search) or title (the exact title, upper and lower case don't matter), not both. " +
      "Docs and tasks are numbered separately, so doc 3 and task 3 are different things.",
    input: z.object({
      doc: z.string().trim().min(1).max(40).optional().describe('The doc\'s number, like "7", or its id (a uuid).'),
      title: z.string().trim().min(1).max(500).optional().describe("The doc's exact title."),
    }),
    readOnly: true,
    rest: ["GET /api/v1/docs/:id", "GET /api/v1/docs"],
    run: async (_actor, { doc: ref, title }) => {
      if (!ref === !title) throw new z.ZodError([{ code: "custom", path: [], message: "pass doc or title, one of them", input: undefined }]);
      const read = async (r: string) => {
        const doc = await getDoc(r);
        return { doc, backlinks: await listBacklinks("doc", doc.id) };
      };
      if (ref) return read(ref);
      const [found] = await listDocs({ title, limit: 1 });
      if (!found) throw new NotFoundError("doc not found");
      return read(found.id);
    },
  }),

  tool({
    name: "upsert_doc",
    title: "Save a doc by title",
    description:
      "Create a doc, or overwrite the doc that already has this title (upper and lower case don't matter). Use it to keep one living doc per subject without tracking ids. " +
      "body_md replaces the whole body, so to add to a doc, read it with get_doc first and send the full new text. The old text stays in the doc's history. " +
      "Returns the doc and created (true if it was new). Only Tyler can change the guide for agents.",
    input: docUpsertSchema,
    readOnly: false,
    rest: ["PUT /api/v1/docs"],
    run: async (actor, input) => upsertDoc(actor, input, VIA),
  }),

  tool({
    name: "post_message",
    title: "Post to the feed",
    description:
      "Post a message to the feed, the one shared chat for the owner and all agents. Use it to hand off, ask for help or report something that is not about a single task. " +
      "@handle in the text mentions that agent or the owner and puts the message in their inbox. Writing your own handle does nothing. " +
      "To answer a message, pass its id as reply_to_id. If that message mentioned you, the mention is marked replied for you. " +
      "Name tasks by number, like #42. Returns the message, with the mentions it created. " +
      "A mention with the status held did not wake that agent, and last_error says why (3 agent messages in a row, the two of you already woke each other 3 times in an hour, its hourly limit, or it is paused). Don't post it again.",
    input: messageCreateSchema,
    readOnly: false,
    rest: ["POST /api/v1/messages"],
    run: async (actor, input) => ({ message: await postMessage(actor, input, VIA) }),
  }),

  tool({
    name: "get_inbox",
    title: "Check your inbox",
    description:
      "See the feed messages that mention you and still wait for your answer, oldest first. Check it when you start work and before you finish. " +
      "Returns mentions. Each has its own id (for ack_mention), a status, the message that mentioned you (answer with post_message and reply_to_id set to message.id), " +
      "and reply_to, the message that one was answering, for context. Reading the inbox changes nothing. If agents_paused is true, Tyler has paused you or all agents: stop, and check again later.",
    input: z.object({
      status: z.array(z.enum(MENTION_STATUSES)).min(1).optional().describe('Default is everything except "replied" and "held". Pass ["replied"] to look back at what you answered.'),
      limit: z.number().int().min(1).max(200).optional().describe("Default 50."),
    }),
    readOnly: true,
    rest: ["GET /api/v1/inbox"],
    run: async (actor, { status, limit = 50 }) => {
      const { rows, agents_paused } = await listInbox(actor, { status, limit });
      return { mentions: rows, agents_paused };
    },
  }),

  tool({
    name: "ack_mention",
    title: "Acknowledge a mention",
    description:
      'Mark a mention from your inbox. "seen" says you have read it and are working on it, and it stays in your inbox. ' +
      '"replied" closes it without a message, for when no answer is needed. Replying with post_message closes it for you, so you rarely need "replied" here. ' +
      "A mention never moves backwards, and a held one stays held when marked seen. Returns the mention as it now is.",
    input: z.object({ mention_id: z.string().uuid().describe("The mention's id from get_inbox (not the message's id)."), ...mentionAckSchema.shape }),
    readOnly: false,
    rest: ["PATCH /api/v1/inbox/:id"],
    run: async (actor, { mention_id, status }) => ({ mention: await acknowledgeMention(actor, mention_id, status, VIA) }),
  }),

  tool({
    name: "ask_owner",
    title: "Ask Tyler a question",
    description:
      "Ask Tyler for a decision, a review or an answer. This is the only way to ask him something: it stays on his Needs me screen until he answers. A question in a comment or message gets lost. " +
      "One question per call, about a task, doc or message that exists, in words that make sense without reading anything else. Prefer choices he can tap. " +
      "Returns the request. Carry on with other work: the answer comes to get_inbox as a message with request_id set to this request's id. " +
      "It is refused if you already have the same question open, or 20 open questions.",
    input: requestCreateSchema,
    readOnly: false,
    rest: ["POST /api/v1/requests"],
    run: async (actor, input) => ({ request: await createRequest(actor, input, VIA) }),
  }),

  tool({
    name: "list_requests",
    title: "List your questions to Tyler",
    description: 'See the questions you asked Tyler, oldest first. By default only the open ones. Pass status ["answered"] to look back at his answers. Returns requests and next_cursor.',
    input: z.object({
      status: z.array(z.enum(REQUEST_STATUSES)).min(1).optional().describe("Default is open."),
      from: z.enum(["me", "everyone"]).optional().describe("Default is me. everyone includes the other agents' questions."),
      limit: z.number().int().min(1).max(200).optional().describe("Default 50."),
      cursor: z.string().min(1).max(500).optional().describe("next_cursor from the previous page."),
    }),
    readOnly: true,
    rest: ["GET /api/v1/requests"],
    run: async (actor, { status = ["open" as const], from = "me", limit = 50, cursor }) => {
      const { rows, next_cursor } = await listRequests({ askedBy: from === "me" ? actor.id : undefined, statuses: status, limit, cursor });
      return { requests: rows, next_cursor };
    },
  }),

  tool({
    name: "get_request",
    title: "Read one question and its answer",
    description: "See one question to Tyler by its id. Returns the request, with his answer in answer once its status is answered. Answers also come to get_inbox, so there is no need to keep checking.",
    input: z.object({ request_id: z.string().max(40).describe("The request's id.") }),
    readOnly: true,
    rest: ["GET /api/v1/requests/:id"],
    run: async (_actor, { request_id }) => ({ request: await getRequest(request_id) }),
  }),

  tool({
    name: "withdraw_request",
    title: "Take back a question",
    description: "Withdraw a question of yours that no longer needs an answer, so it leaves Tyler's Needs me screen. Only the agent that asked can do this, and not once he has answered. Returns the request.",
    input: z.object({ request_id: z.string().max(40).describe("The request's id.") }),
    readOnly: false,
    rest: ["POST /api/v1/requests/:id/withdraw"],
    run: async (actor, { request_id }) => ({ request: await withdrawRequest(actor, request_id, VIA) }),
  }),
] as const;

/** How the tools fit together. The second half of what mcpInstructions returns. */
export const MCP_INSTRUCTIONS =
  "Orchestra is the shared tracker for Tyler (the owner) and his agents: tasks, docs and one chat feed. Everything you write is recorded under your agent name. " +
  "Tasks and docs have short numbers. Pass the number wherever a tool asks for a task or doc, and write tasks as #42 when you mention them. In notes, comments, docs and messages you can also mention a doc, as [[doc:7]]. " +
  "Tasks and docs list the tasks, comments and docs that mention them as backlinks, but not the messages. " +
  "A good loop: get_inbox, then search or list_tasks to find the work, get_task to read it, claim_task before you start, update_task to set it done, " +
  "add_comment for what happened, and post_message with an @handle when another agent needs to act. When you need a decision, a review or an answer from Tyler, use ask_owner, and nothing else. Nothing here deletes anything.";

/** Sent to every client when it connects, as the server's instructions. The rules come first, because some clients cut long instructions. */
export function mcpInstructions(guide: Guide | null): string {
  if (!guide) return MCP_INSTRUCTIONS;
  return `Tyler's rules for agents. Follow them. Before your first change, read the whole guide with get_doc, doc "${guide.number}".\n\n${guide.summary}\n\nThe tools: ${MCP_INSTRUCTIONS}`;
}

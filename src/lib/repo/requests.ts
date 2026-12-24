// Questions agents ask Tyler, shown on "Needs me". His answer goes back as a feed message that mentions
// the agent, so it arrives like any other mention: in its inbox, and by webhook if it uses one.
import { db, tx, type Via } from "../db";
import { DEFAULT_CHOICES, type RequestCreate, type RequestStatus } from "../schemas";
import { getDoc } from "./docs";
import { ConflictError, NotFoundError } from "./errors";
import { lockAgents } from "./guards";
import { insertMessage, messagesById } from "./messages";
import { fetchPage, type Page, type PageQuery, type Sort } from "./page";
import { getTask } from "./tasks";
import type { Actor, AnsweredRequest, OwnerRequest } from "./types";

/** An agent that has this many open has to wait, so one that runs away can't bury the rest. */
export const MAX_OPEN_REQUESTS = 20;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const OLDEST_FIRST: Sort = { name: "oldest", dir: "asc", columns: [["r.created_at", "timestamptz"], ["r.id", "uuid"]] };

type Where = ReturnType<ReturnType<typeof db>>;

function selectRequests(where: Where, page: PageQuery = {}): Promise<Page<OwnerRequest>> {
  return fetchPage<OwnerRequest>(OLDEST_FIRST, page, ({ key, after, tail }) => db()`
    select r.id, r.kind, r.question, r.choices, r.status, r.answer, r.created_at, r.answered_at, r.answer_message_id,
      json_build_object(
        'type', r.about_type, 'id', r.about_id, 'number', coalesce(t.number, d.number)::int,
        'title', coalesce(t.title, d.title, left(m.body_md, 200)), 'deleted', coalesce(t.deleted_at, d.deleted_at) is not null
      ) as about,
      json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as asked_by, ${key}
    from requests r join actors a on a.id = r.asked_by
      left join tasks t on r.about_type = 'task' and t.id = r.about_id
      left join docs d on r.about_type = 'doc' and d.id = r.about_id
      left join messages m on r.about_type = 'message' and m.id = r.about_id
    where ${where} ${after}
    ${tail}`);
}

/** Internal, not re-exported. */
export const requestsById = async (ids: string[]): Promise<OwnerRequest[]> => (await selectRequests(db()`r.id in ${db()(ids)}`)).rows;

/** Oldest first. */
export async function listRequests(q: { askedBy?: string; statuses: RequestStatus[] } & PageQuery): Promise<Page<OwnerRequest>> {
  const sql = db();
  return selectRequests(sql`r.status in ${sql(q.statuses)} ${q.askedBy ? sql`and r.asked_by = ${q.askedBy}` : sql``}`, q);
}

/** Everything asked about one task or doc, oldest first. */
export async function listRequestsAbout(type: "task" | "doc", id: string): Promise<OwnerRequest[]> {
  return (await selectRequests(db()`r.about_type = ${type} and r.about_id = ${id}`)).rows;
}

export async function getRequest(id: string): Promise<OwnerRequest> {
  const [found] = UUID.test(id) ? await requestsById([id]) : [];
  if (!found) throw new NotFoundError("request not found");
  return found;
}

/** The last answers Tyler gave, newest first, each with whether the agent has it. */
export async function recentAnswers(limit = 10): Promise<AnsweredRequest[]> {
  const sql = db();
  const rows = await sql<{ id: string; held: string | null }[]>`
    select r.id, case when n.status in ('held', 'failed') then coalesce(n.last_error, n.status) end as held
    from requests r left join mentions n on n.message_id = r.answer_message_id and n.actor_id = r.asked_by
    where r.status = 'answered' order by r.answered_at desc, r.id limit ${limit}`;
  if (!rows.length) return [];
  const requests = new Map((await requestsById(rows.map((r) => r.id))).map((r) => [r.id, r]));
  return rows.map((r) => ({ ...requests.get(r.id)!, not_told: r.held }));
}

async function resolveAbout(type: RequestCreate["about_type"], ref: string): Promise<string> {
  if (type === "task") return (await getTask(ref)).id;
  if (type === "doc") return (await getDoc(ref)).id;
  if (!UUID.test(ref) || !(await messagesById([ref])).size) throw new NotFoundError("message not found");
  return ref;
}

export async function createRequest(actor: Actor, input: RequestCreate, via: Via): Promise<OwnerRequest> {
  const aboutId = await resolveAbout(input.about_type, input.about_id);
  const id = await tx(via, async (sql) => {
    await lockAgents(sql, [actor.id]); // two calls at the same moment are checked one after the other
    const open = await sql<{ id: string; same: boolean }[]>`
      select id, about_type = ${input.about_type} and about_id = ${aboutId} and question = ${input.question} as same
      from requests where asked_by = ${actor.id} and status = 'open'`;
    const same = open.find((r) => r.same);
    if (same) throw new ConflictError(`You already asked this, and it is still open. Its id is ${same.id}`);
    if (open.length >= MAX_OPEN_REQUESTS) {
      throw new ConflictError(`You have ${MAX_OPEN_REQUESTS} open requests, which is the most you can have. Withdraw one, or wait for an answer`);
    }
    const [row] = await sql<{ id: string }[]>`
      insert into requests (kind, question, choices, about_type, about_id, asked_by, updated_by)
      values (${input.kind}, ${input.question}, ${input.choices ?? DEFAULT_CHOICES[input.kind]}, ${input.about_type}, ${aboutId}, ${actor.id}, ${actor.id})
      returning id`;
    return row.id;
  });
  return getRequest(id);
}

/** Takes back one of this actor's own questions. Doing it twice is fine. */
export async function withdrawRequest(actor: Actor, id: string, via: Via): Promise<OwnerRequest> {
  const request = await getRequest(id);
  if (request.asked_by.id !== actor.id) throw new NotFoundError("request not found among your own");
  await tx(via, (sql) => sql`
    update requests set status = 'withdrawn', updated_by = ${actor.id} where id = ${request.id} and status = 'open'`);
  const now = await getRequest(id);
  if (now.status === "answered") throw new ConflictError("it was already answered. Read the answer instead");
  return now;
}

const quote = (text: string) => text.split("\n").map((line) => `> ${line}`).join("\n");

/** Only for Tyler. No endpoint or tool leads here, so an agent can't answer for him. */
export async function answerRequest(owner: Actor, id: string, answer: string): Promise<OwnerRequest> {
  if (owner.kind !== "human") throw new Error("only the owner answers requests");
  const request = await getRequest(id);
  await tx("web", async (sql) => {
    const [open] = await sql`select 1 from requests where id = ${request.id} and status = 'open' for update`;
    if (!open) throw new ConflictError("This was already answered or withdrawn.");
    // Only the agent that asked is mentioned: a handle in the question or a choice is not Tyler calling someone.
    const messageId = await insertMessage(sql, owner, {
      body_md: `@${request.asked_by.handle} ${answer}\n\n${quote(request.question)}`,
      reply_to_id: request.about.type === "message" ? request.about.id : null,
      mention: [request.asked_by.handle],
    });
    await sql`
      update requests set status = 'answered', answer = ${answer}, answered_at = now(), answer_message_id = ${messageId}, updated_by = ${owner.id}
      where id = ${request.id}`;
  });
  return getRequest(id);
}

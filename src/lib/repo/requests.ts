// Questions agents ask Tyler, shown on "Needs me". His answer goes back as a feed message that mentions
// the agent, so it arrives like any other mention: in its inbox, and by webhook or routine if it uses one.
import { db, tx, type Via } from "../db";
import { DEFAULT_CHOICES, type MentionStatus, type RequestCreate, type RequestStatus } from "../schemas";
import { getDoc } from "./docs";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { agentsPaused, checkAskLimit, lockAgents } from "./guards";
import { insertMessage, messagesById } from "./messages";
import { notifyOf } from "./notifications";
import { fetchPage, type Page, type PageQuery, type Sort } from "./page";
import { getTask } from "./tasks";
import { LIVE_CONNECTION } from "./oauth";
import type { Actor, DeliveredRequest, OwnerRequest } from "./types";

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
export async function listRequestsAbout(type: "task" | "doc", id: string): Promise<DeliveredRequest[]> {
  return withDelivery((await selectRequests(db()`r.about_type = ${type} and r.about_id = ${id}`)).rows);
}

/** Adds what Tyler should know when an agent doesn't have his answer yet. */
async function withDelivery(requests: OwnerRequest[]): Promise<DeliveredRequest[]> {
  const ids = requests.filter((r) => r.status === "answered").map((r) => r.id);
  if (!ids.length) return requests.map((r) => ({ ...r, delivery_note: null }));
  const sql = db();
  const rows = await sql<{ id: string; status: MentionStatus | null; paused: boolean; can_read: boolean }[]>`
    select r.id, n.status, a.paused, a.active and (
        exists (select 1 from api_keys k where k.actor_id = a.id and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()))
        or exists (select 1 from oauth_grants g where g.actor_id = a.id and ${sql.unsafe(LIVE_CONNECTION)})
      ) as can_read
    from requests r join actors a on a.id = r.asked_by
      left join mentions n on n.message_id = r.answer_message_id and n.actor_id = r.asked_by
    where r.id in ${sql(ids)}`;
  const allPaused = await agentsPaused();
  const notes = new Map(
    rows.map((r) => {
      if (r.status && !["pending", "failed"].includes(r.status)) return [r.id, null];
      if (!r.can_read) return [r.id, "has no working key or connected app, so it can't read this"];
      if (r.status === "failed") return [r.id, "could not be reached. The answer is still in its inbox"];
      if (r.paused || allPaused) return [r.id, "is paused, and gets this when you resume it"];
      return [r.id, null];
    }),
  );
  return requests.map((r) => ({ ...r, delivery_note: notes.get(r.id) ?? null }));
}

export async function getRequest(id: string): Promise<OwnerRequest> {
  const [found] = UUID.test(id) ? await requestsById([id]) : [];
  if (!found) throw new NotFoundError("request not found");
  return found;
}

/** The last answers Tyler gave, newest first. */
export async function recentAnswers(limit = 10): Promise<DeliveredRequest[]> {
  const sql = db();
  const rows = await sql<{ id: string }[]>`select id from requests where status = 'answered' order by answered_at desc, id limit ${limit}`;
  if (!rows.length) return [];
  const requests = new Map((await withDelivery(await requestsById(rows.map((r) => r.id)))).map((r) => [r.id, r]));
  return rows.map((r) => requests.get(r.id)!);
}

async function resolveAbout(type: RequestCreate["about_type"], ref: string): Promise<string> {
  if (type === "task") return (await getTask(ref)).id;
  if (type === "doc") return (await getDoc(ref)).id;
  if (!UUID.test(ref) || !(await messagesById([ref])).size) throw new NotFoundError("message not found");
  return ref;
}

export async function createRequest(actor: Actor, input: RequestCreate, via: Via): Promise<OwnerRequest> {
  if (actor.kind === "human") throw new ValidationError("Only agents ask the owner. You are the owner");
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
    await checkAskLimit(sql, actor.id);
    const [row] = await sql<{ id: string }[]>`
      insert into requests (kind, question, choices, about_type, about_id, asked_by, updated_by)
      values (${input.kind}, ${input.question}, ${input.choices ?? DEFAULT_CHOICES[input.kind]}, ${input.about_type}, ${aboutId}, ${actor.id}, ${actor.id})
      returning id`;
    await notifyOf(sql, "request", row.id);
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

// Markdown and readers also end a line at these, and every line of the agent's text has to stay inside the quote.
const quote = (text: string) => text.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/).map((line) => `> ${line}`).join("\n");

/** Only for Tyler. No endpoint or tool leads here, so an agent can't answer for him. */
export async function answerRequest(owner: Actor, id: string, answer: string): Promise<OwnerRequest> {
  if (owner.kind !== "human") throw new Error("only the owner answers requests");
  const request = await getRequest(id);
  await tx("web", async (sql) => {
    const [open] = await sql`select 1 from requests where id = ${request.id} and status = 'open' for update`;
    if (!open) throw new ConflictError("This was already answered or withdrawn.");
    // A handle in the question or in a choice was written by the agent, so it is not Tyler calling someone.
    const inHisWords = request.choices.includes(answer) ? "" : answer;
    const messageId = await insertMessage(sql, owner, {
      body_md: `@${request.asked_by.handle} ${answer}\n\n${quote(request.question)}`,
      reply_to_id: request.about.type === "message" ? request.about.id : null,
      mentions_in: `@${request.asked_by.handle} ${inHisWords}`,
      never_hold: request.asked_by.id, // he answers only once, so while the agent is paused the answer has to wait for it
    });
    await sql`
      update requests set status = 'answered', answer = ${answer}, answered_at = now(), answer_message_id = ${messageId}, updated_by = ${owner.id}
      where id = ${request.id}`;
  });
  return getRequest(id);
}

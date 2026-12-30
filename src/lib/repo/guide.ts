// The guide for agents: one doc that Tyler edits and every agent is pointed to when it connects.
import type postgres from "postgres";
import { db, tx } from "../db";
import { GUIDE_BODY, GUIDE_START, GUIDE_TITLE, guideSummary } from "../guide";
import { parseRefs } from "../refs";
import { getOwner } from "./actors";
import { ValidationError } from "./errors";
import { saveLinks } from "./links";
import type { Actor, Guide } from "./types";

// server_settings holds which doc it is, so renaming the doc changes nothing.
type Sql = postgres.Sql | postgres.TransactionSql;

const SETTING = "agent_guide_doc";

async function findGuide(): Promise<Guide | null> {
  const [doc] = await db()<(Omit<Guide, "summary"> & { body_md: string })[]>`
    select d.id, d.number::int as number, d.title, d.updated_at, left(d.body_md, ${GUIDE_START}) as body_md
    from server_settings s join docs d on d.id::text = s.value
    where s.name = ${SETTING}`;
  if (!doc) return null;
  const { body_md, ...rest } = doc;
  return { ...rest, summary: guideSummary(body_md) };
}

/** The guide, written the first time anyone asks for it. null only on a preview build that has none yet. */
export async function getGuide(): Promise<Guide | null> {
  const found = await findGuide();
  if (found) return found;
  // A preview may share the live database, and an unmerged guide must not land there. Same rule as scripts/migrate.mjs.
  if (process.env.VERCEL_ENV === "preview" && process.env.MIGRATE_PREVIEWS !== "1") return null;

  const owner = await getOwner();
  const refs = parseRefs(GUIDE_BODY);
  await tx("system", async (sql) => {
    // Two agents connecting at once must not write two.
    await sql`select pg_advisory_xact_lock(hashtextextended(${SETTING}, 0))`;
    const [taken] = await sql`select 1 from server_settings where name = ${SETTING}`;
    if (taken) return;
    const [doc] = await sql<{ id: string }[]>`
      insert into docs (title, body_md, created_by, updated_by) values (${GUIDE_TITLE}, ${GUIDE_BODY}, ${owner.id}, ${owner.id})
      returning id`;
    await saveLinks(sql, { type: "doc", id: doc.id }, refs);
    await sql`insert into server_settings (name, value) values (${SETTING}, ${doc.id})`;
  });
  return findGuide();
}

async function isGuide(docId: string, sql: Sql = db()): Promise<boolean> {
  const [row] = await sql`select 1 from server_settings where name = ${SETTING} and value = ${docId}`;
  return Boolean(row);
}

/**
 * Internal. Every agent follows the guide, so one agent must not be able to rewrite the rules for the others.
 * Inside a transaction, pass its sql, so the check doesn't wait for a second connection.
 */
export async function checkMayEdit(actor: Actor, docId: string, sql?: Sql) {
  if (actor.kind === "agent" && (await isGuide(docId, sql))) {
    throw new ValidationError("Only Tyler can change the guide for agents. Suggest the new wording with ask_owner or POST /api/v1/requests, about this doc.");
  }
}

/** Internal. A second doc with the guide's title could pass for the guide when an agent looks it up by title. */
export async function checkMayTitle(actor: Actor, title: string) {
  if (actor.kind !== "agent") return;
  const [taken] = await db()`
    select 1 from server_settings s join docs d on d.id::text = s.value where s.name = ${SETTING} and lower(d.title) = lower(${title})`;
  if (taken) throw new ValidationError("That is the title of the guide for agents. Pick another one.");
}

/** Internal. Agents would connect with no rules, and nothing on screen brings a deleted doc back. */
export async function checkMayDelete(docId: string) {
  if (await isGuide(docId)) throw new ValidationError("The guide for agents can't be deleted. Tyler can edit it instead.");
}

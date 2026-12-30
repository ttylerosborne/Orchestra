// Files attached to things. Bytes go through src/lib/storage, and a row is only written once
// the contents have been checked.
import { randomUUID } from "node:crypto";
import { db, tx, type Via } from "../db";
import { canShowInline, checkClaim, checkFile, cleanFilename } from "../file-types";
import { readToken, signToken } from "../signed";
import { fileStore, type UploadTarget } from "../storage";
import { getDoc } from "./docs";
import { logError } from "./error-log";
import { NotFoundError, UploadMissingError, ValidationError } from "./errors";
import { checkMayEdit } from "./guide";
import { fetchPage, type Page, type PageQuery, type Sort } from "./page";
import { getTask } from "./tasks";
import type { Actor, Attachment, FileOwner } from "./types";

/** What an upload in progress is for. Signed and handed to the client, so nothing is stored until it finishes. */
type UploadTicket = { actor: string; owner: FileOwner; filename: string; path: string };
const UPLOAD_TOKEN = "upload";
const UPLOAD_SECONDS = 3600;

/** Resolves the owner (a task or doc by uuid or number) and fails if it's gone. Messages get a case here when they can hold files. */
async function resolveOwner(owner: FileOwner): Promise<FileOwner> {
  switch (owner.type) {
    case "task":
      return { type: "task", id: (await getTask(owner.id)).id };
    case "doc":
      return { type: "doc", id: (await getDoc(owner.id)).id };
  }
}

const OLDEST_FIRST: Sort = { name: "oldest", dir: "asc", columns: [["f.created_at", "timestamptz"], ["f.id", "uuid"]] };

function selectFiles(where: ReturnType<ReturnType<typeof db>>, page: PageQuery = {}) {
  return fetchPage<Attachment>(OLDEST_FIRST, page, ({ key, after, tail }) => db()`
    select f.id, f.owner_type, f.owner_id, f.filename, f.mime, f.size_bytes, f.created_at,
      json_build_object('id', a.id, 'handle', a.handle, 'display_name', a.display_name, 'kind', a.kind) as uploaded_by, ${key}
    from attachments f join actors a on a.id = f.uploaded_by
    where f.deleted_at is null and ${where} ${after}
    ${tail}`);
}

export async function listFiles(ref: FileOwner): Promise<Attachment[]> {
  return (await listFilesPage(ref)).rows;
}

export async function listFilesPage(ref: FileOwner, page: PageQuery = {}): Promise<Page<Attachment>> {
  const owner = await resolveOwner(ref);
  return selectFiles(db()`f.owner_type = ${owner.type} and f.owner_id = ${owner.id}`, page);
}

export async function getFile(id: string): Promise<Attachment> {
  const [file] = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? (await selectFiles(db()`f.id = ${id}`)).rows : [];
  if (!file) throw new NotFoundError("file not found");
  // A file on a deleted task or doc is gone with it.
  await resolveOwner({ type: file.owner_type, id: file.owner_id });
  return file;
}

/** Internal, not re-exported. Leaves out removed ones, but not the files of a deleted task. */
export const filesById = async (ids: string[]) => (await selectFiles(db()`f.id in ${db()(ids)}`)).rows;

/** Every file id an owner has had, removed ones included, so its history stays complete. */
export async function attachmentIds(owner: FileOwner): Promise<string[]> {
  const rows = await db()<{ id: string }[]>`select id from attachments where owner_type = ${owner.type} and owner_id = ${owner.id}`;
  return rows.map((r) => r.id);
}

/** Where a new file goes. Noted as pending until record() attaches it. */
async function newPath() {
  const path = `${new Date().getUTCFullYear()}/${randomUUID()}`;
  await db()`insert into pending_uploads (storage_path) values (${path})`;
  return path;
}

async function record(actor: Actor, owner: FileOwner, path: string, file: { filename: string; mime: string; size: number }, via: Via): Promise<Attachment> {
  await tx(via, async (sql) => {
    await sql`
      insert into attachments (owner_type, owner_id, storage_path, filename, mime, size_bytes, uploaded_by, updated_by)
      values (${owner.type}, ${owner.id}, ${path}, ${file.filename}, ${file.mime}, ${file.size}, ${actor.id}, ${actor.id})
      on conflict (storage_path) do nothing`;
    await sql`delete from pending_uploads where storage_path = ${path}`;
  });
  return (await fileAt(path))!;
}

async function fileAt(path: string): Promise<Attachment | null> {
  const [row] = await db()<{ id: string }[]>`select id from attachments where storage_path = ${path}`;
  return row ? getFile(row.id) : null;
}

/** One-step upload, for bytes that came through the server. */
export async function uploadFile(actor: Actor, ref: FileOwner, input: { filename: string; bytes: Uint8Array }, via: Via): Promise<Attachment> {
  const owner = await resolveOwner(ref);
  if (owner.type === "doc") await checkMayEdit(actor, owner.id);
  const checked = checkFile(cleanFilename(input.filename), input.bytes);
  const path = await newPath();
  await fileStore().put(path, input.bytes, checked.mime);
  return record(actor, owner, path, { ...checked, size: input.bytes.length }, via);
}

/** Two-step upload, part one: where to send the bytes, and the token that finishes it. */
export async function startUpload(
  actor: Actor,
  ref: FileOwner,
  input: { filename: string; size_bytes: number },
): Promise<{ upload: UploadTarget; upload_token: string }> {
  const owner = await resolveOwner(ref);
  if (owner.type === "doc") await checkMayEdit(actor, owner.id);
  const filename = cleanFilename(input.filename);
  const mime = checkClaim(filename, input.size_bytes);
  const path = await newPath();
  const upload = await fileStore().uploadTarget(path, mime);
  const ticket: UploadTicket = { actor: actor.id, owner, filename, path };
  return { upload, upload_token: await signToken(UPLOAD_TOKEN, ticket, UPLOAD_SECONDS) };
}

/** Two-step upload, part two: check what arrived and attach it. Safe to repeat. */
export async function finishUpload(actor: Actor, token: string, via: Via): Promise<Attachment> {
  const ticket = await readToken<UploadTicket>(UPLOAD_TOKEN, token);
  if (!ticket || ticket.actor !== actor.id) throw new ValidationError("That upload has expired or isn't yours. Start it again.");
  const done = await fileAt(ticket.path);
  if (done) return done;
  const owner = await resolveOwner(ticket.owner);
  const store = fileStore();
  const bytes = await store.read(ticket.path);
  if (!bytes) throw new UploadMissingError();
  let checked;
  try {
    checked = checkFile(ticket.filename, bytes);
  } catch (e) {
    await store.remove(ticket.path);
    throw e;
  }
  return record(actor, owner, ticket.path, { ...checked, size: bytes.length }, via);
}

const REMOVE_AT_ONCE = 20;
const MAX_BATCHES = 50;

/**
 * Removes uploads that were started more than a day ago and never attached. Nobody can finish them any more, because
 * the token for that lasts an hour. Files that were attached are never touched, also not after they were removed.
 */
export async function removeUnfinishedUploads(): Promise<{ removed: number }> {
  const store = fileStore();
  let removed = 0;
  let after = "-infinity"; // moves past files that couldn't be removed, so they don't hold up the rest
  for (let i = 0; i < MAX_BATCHES; i++) {
    const batch = await db()<{ storage_path: string; started_at: string }[]>`
      select storage_path, started_at::text as started_at from pending_uploads p
      where started_at < now() - interval '1 day' and started_at > ${after}::timestamptz
        and not exists (select 1 from attachments f where f.storage_path = p.storage_path)
      order by started_at limit ${REMOVE_AT_ONCE}`;
    if (!batch.length) break;
    after = batch[batch.length - 1].started_at;
    const results = await Promise.allSettled(batch.map((p) => store.remove(p.storage_path)));
    const gone = batch.filter((_, n) => results[n].status === "fulfilled").map((p) => p.storage_path);
    const failed = results.find((r) => r.status === "rejected");
    if (failed) {
      console.error(`upload cleanup: ${batch.length - gone.length} files stay for the next night`, failed.reason);
      await logError(failed.reason, { source: "system", route: "Upload cleanup", actor: null });
    }
    if (gone.length) await db()`delete from pending_uploads where storage_path in ${db()(gone)}`;
    removed += gone.length;
  }
  return { removed };
}

/** A link that works for a minute. PDFs and pictures open in the browser unless a download is asked for. */
export async function fileDownloadUrl(id: string, { download = false } = {}): Promise<string> {
  const file = await getFile(id);
  const [{ storage_path }] = await db()<{ storage_path: string }[]>`select storage_path from attachments where id = ${file.id}`;
  return fileStore().downloadUrl(storage_path, file.mime, download || !canShowInline(file.mime) ? file.filename : undefined);
}

/** Hides the file. The bytes stay in storage so it can be restored. */
export async function deleteFile(actor: Actor, id: string, via: Via) {
  const file = await getFile(id);
  if (file.owner_type === "doc") await checkMayEdit(actor, file.owner_id);
  await tx(via, (sql) => sql`update attachments set deleted_at = now(), updated_by = ${actor.id} where id = ${file.id}`);
}

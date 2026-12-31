"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner, signIn } from "@/lib/auth";
import { safeNextPath } from "@/lib/next-path";
import { answerUrl, originOf, readAuthorizeRequest } from "@/lib/oauth";
import * as repo from "@/lib/repo";
import {
  agentCreateSchema,
  agentKeyExpirySchema,
  agentLimitsSchema,
  agentTriggerSchema,
  commentCreateSchema,
  docBodySchema,
  docCreateSchema,
  docUpdateSchema,
  listCreateSchema,
  listUpdateSchema,
  messageCreateSchema,
  notificationSettingsSchema,
  pushDeviceSchema,
  requestAnswerSchema,
  taskCreateSchema,
  taskUpdateSchema,
  uploadFinishSchema,
  uploadStartSchema,
} from "@/lib/schemas";
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS, SESSION_DAYS, createSessionToken, readSession } from "@/lib/session";

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : undefined;
};

// ---------- auth ----------

export async function login(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  const result = await signIn(await headers(), str(fd, "password") ?? "");
  if ("error" in result) return { error: result.error };
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(), {
    ...SESSION_COOKIE_OPTIONS,
    maxAge: SESSION_DAYS * 86400,
  });
  await repo.getOwner();
  redirect(safeNextPath(str(fd, "next")));
}

/** In the iPhone app this signs out the app too, or it would sign itself right back in. */
export async function logout() {
  const deviceId = (await readSession((await cookies()).get(SESSION_COOKIE)?.value))?.deviceId;
  if (deviceId) await repo.revokeOwnerDevice(deviceId);
  (await cookies()).set(SESSION_COOKIE, "", { ...SESSION_COOKIE_OPTIONS, maxAge: 0 });
  redirect("/login");
}

/** Signs one of his devices out, for example a lost iPhone. */
export async function revokeOwnerDeviceAction(fd: FormData) {
  await requireOwner();
  await repo.revokeOwnerDevice(str(fd, "id")!);
  revalidatePath("/settings");
}

/** Ends the session of every browser and device, this one included. Agents keep their keys. */
export async function signOutEverywhereAction() {
  await requireOwner();
  await repo.signOutEverywhere();
  await logout();
}

// ---------- lists ----------

export async function createListAction(fd: FormData) {
  const me = await requireOwner();
  const { name } = listCreateSchema.parse({ name: str(fd, "name") });
  const list = await repo.createList(me, { name }, "web");
  revalidatePath("/", "layout");
  redirect(`/lists/${list.id}`);
}

export async function renameListAction(fd: FormData) {
  const me = await requireOwner();
  await repo.updateList(me, str(fd, "id")!, listUpdateSchema.parse({ name: str(fd, "name") }), "web");
  revalidatePath("/", "layout");
}

export async function colorListAction(fd: FormData) {
  const me = await requireOwner();
  await repo.updateList(me, str(fd, "id")!, listUpdateSchema.parse({ color: str(fd, "color") || null }), "web");
  revalidatePath("/", "layout");
}

/** Puts a list right after another one, or first when afterId is null. */
export async function reorderListAction(id: string, afterId: string | null) {
  const me = await requireOwner();
  await repo.updateList(me, id, listUpdateSchema.parse({ after_id: afterId }), "web");
  revalidatePath("/", "layout");
}

export async function archiveListAction(fd: FormData) {
  const me = await requireOwner();
  await repo.updateList(me, str(fd, "id")!, { archived: true }, "web");
  revalidatePath("/", "layout");
  redirect("/lists");
}

export async function restoreListAction(fd: FormData) {
  const me = await requireOwner();
  await repo.updateList(me, str(fd, "id")!, { archived: false }, "web");
  revalidatePath("/", "layout");
}

// ---------- tasks ----------

export async function createTaskAction(fd: FormData) {
  const me = await requireOwner();
  const input = taskCreateSchema.parse({
    list_id: str(fd, "list_id") || undefined,
    parent_id: str(fd, "parent_id") || null,
    title: str(fd, "title"),
    status: str(fd, "status") || undefined,
    priority: str(fd, "priority") || null,
    due_date: str(fd, "due_date") || null,
  });
  await repo.createTask(me, input, "web");
  revalidatePath("/", "layout");
}

export async function updateTaskAction(fd: FormData) {
  const me = await requireOwner();
  const id = str(fd, "id")!;
  const raw: Record<string, unknown> = {};
  for (const k of ["title", "notes_md", "status", "list_id"]) {
    const v = str(fd, k);
    if (v !== undefined) raw[k] = v;
  }
  for (const k of ["priority", "due_date"]) {
    if (fd.has(k)) raw[k] = str(fd, k) || null;
  }
  await repo.updateTask(me, id, taskUpdateSchema.parse(raw), "web");
  revalidatePath("/", "layout");
}

/** Puts a task right after another one, or first when afterId is null. */
export async function reorderTaskAction(id: string, afterId: string | null) {
  const me = await requireOwner();
  await repo.updateTask(me, id, taskUpdateSchema.parse({ after_id: afterId }), "web");
  revalidatePath("/", "layout");
}

/** Makes a task a subtask of another, or a normal task when parent_id is empty. */
export async function setParentAction(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  const me = await requireOwner();
  try {
    await repo.updateTask(me, str(fd, "id")!, taskUpdateSchema.parse({ parent_id: str(fd, "parent_id") || null }), "web");
  } catch (e) {
    if (e instanceof repo.ValidationError || e instanceof repo.NotFoundError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return {};
}

export async function toggleDoneAction(fd: FormData) {
  const me = await requireOwner();
  const id = str(fd, "id")!;
  const done = str(fd, "done") === "1";
  await repo.updateTask(me, id, { status: done ? "done" : "todo" }, "web");
  revalidatePath("/", "layout");
}

export async function deleteTaskAction(fd: FormData) {
  const me = await requireOwner();
  const id = str(fd, "id")!;
  const task = await repo.getTask(id);
  await repo.deleteTask(me, id, "web");
  revalidatePath("/", "layout");
  redirect(task.parent_id ? `/tasks/${task.parent_id}` : `/lists/${task.list_id}`);
}

export async function restoreTaskAction(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  const me = await requireOwner();
  try {
    await repo.restoreTask(me, str(fd, "id")!, "web");
  } catch (e) {
    if (e instanceof repo.ValidationError || e instanceof repo.NotFoundError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return {};
}

export async function addCommentAction(fd: FormData) {
  const me = await requireOwner();
  const { body_md } = commentCreateSchema.parse({ body_md: str(fd, "body_md") });
  await repo.addComment(me, str(fd, "task_id")!, body_md, "web");
  revalidatePath("/", "layout");
}

// ---------- docs ----------

export async function createDocAction(fd: FormData) {
  const me = await requireOwner();
  const doc = await repo.createDoc(me, docCreateSchema.parse({ title: str(fd, "title") }), "web");
  revalidatePath("/", "layout");
  redirect(`/docs/${doc.id}`);
}

/** Title and list. The body saves through saveDocBodyAction. */
export async function updateDocAction(fd: FormData) {
  const me = await requireOwner();
  const raw: Record<string, unknown> = {};
  if (fd.has("title")) raw.title = str(fd, "title");
  if (fd.has("list_id")) raw.list_id = str(fd, "list_id") || null;
  await repo.updateDoc(me, str(fd, "id")!, docUpdateSchema.parse(raw), "web");
  revalidatePath("/", "layout");
}

export type SaveDocBodyResult =
  | { ok: true; body_hash: string; edit_id: number | null }
  | { ok: false; changed_by: string; body_md: string; body_hash: string };

export async function saveDocBodyAction(id: string, input: unknown): Promise<SaveDocBodyResult> {
  const me = await requireOwner();
  try {
    const { doc, edit_id } = await repo.saveDocBody(me, id, docBodySchema.parse(input), "web");
    revalidatePath("/", "layout");
    return { ok: true, body_hash: doc.body_hash, edit_id };
  } catch (e) {
    if (!(e instanceof repo.ConflictError)) throw e;
    const doc = await repo.getDoc(id);
    return { ok: false, changed_by: doc.updated_by_actor.display_name, body_md: doc.body_md, body_hash: doc.body_hash };
  }
}

export async function restoreDocVersionAction(fd: FormData) {
  const me = await requireOwner();
  const id = str(fd, "id")!;
  const version = await repo.getDocVersion(id, Number(str(fd, "entry_id")));
  await repo.updateDoc(me, id, { body_md: version.body_md }, "web");
  revalidatePath("/", "layout");
  redirect(`/docs/${id}`);
}

export async function deleteDocAction(fd: FormData) {
  const me = await requireOwner();
  await repo.deleteDoc(me, str(fd, "id")!, "web");
  revalidatePath("/", "layout");
  redirect("/docs");
}

// ---------- feed ----------

/** Called by the feed's composer, which reloads the feed itself. */
export async function postMessageAction(input: { body_md: string; reply_to_id?: string }): Promise<{ error?: string }> {
  const me = await requireOwner();
  const parsed = messageCreateSchema.safeParse(input);
  if (!parsed.success) return { error: "A message needs some text, up to 20,000 characters." };
  await repo.postMessage(me, parsed.data, "web");
  return {};
}

// ---------- files ----------

/** The reason to show when a file can't be added. Anything unexpected is still thrown. */
function fileProblem(e: unknown): { error: string } {
  // The page only finishes an upload that arrived, so the bytes were refused and the answer saying why got lost.
  if (e instanceof repo.UploadMissingError) return { error: "That file was refused. Its contents don't match its name, or it's too big." };
  if (e instanceof repo.ValidationError || e instanceof repo.NotFoundError || e instanceof repo.StorageNotReadyError) {
    return { error: e.message };
  }
  throw e;
}

/** Step one: where the browser sends the bytes. They can't come through here, because Vercel caps request bodies. */
export async function startUploadAction(owner: repo.FileOwner, input: { filename: string; size_bytes: number }) {
  const me = await requireOwner();
  // The schema can't take a size of 0, so an empty file is named here.
  if (input.size_bytes === 0) return { error: "That file is empty." };
  try {
    return await repo.startUpload(me, owner, uploadStartSchema.parse(input));
  } catch (e) {
    return fileProblem(e);
  }
}

/** Step two: check what arrived and attach it. */
export async function finishUploadAction(token: string): Promise<{ error?: string }> {
  const me = await requireOwner();
  try {
    await repo.finishUpload(me, uploadFinishSchema.parse({ upload_token: token }).upload_token, "web");
  } catch (e) {
    return fileProblem(e);
  }
  revalidatePath("/", "layout");
  return {};
}

export async function deleteFileAction(fd: FormData) {
  const me = await requireOwner();
  try {
    await repo.deleteFile(me, str(fd, "id")!, "web");
  } catch (e) {
    // Already removed, by an agent or in another tab. The refresh below takes it off the page.
    if (!(e instanceof repo.NotFoundError)) throw e;
  }
  revalidatePath("/", "layout");
}

/** These messages have been on Tyler's screen. */
export async function markRepliesReadAction(messageIds: string[]): Promise<repo.UnreadSummary> {
  await requireOwner();
  await repo.markRepliesRead(messageIds);
  return repo.unreadSummary();
}

// ---------- questions from agents ----------

export async function answerRequestAction(input: { id: string; answer: string }): Promise<{ error?: string }> {
  const me = await requireOwner();
  const parsed = requestAnswerSchema.safeParse(input);
  if (!parsed.success) return { error: "An answer needs some text, up to 2,000 characters." };
  let error: string | undefined;
  try {
    await repo.answerRequest(me, parsed.data.id, parsed.data.answer);
  } catch (e) {
    if (!(e instanceof repo.ConflictError || e instanceof repo.NotFoundError)) throw e;
    error = e.message;
  }
  revalidatePath("/", "layout");
  return { error };
}

// ---------- notifications ----------

/** Turns notifications on for the browser that sends this. */
export async function addPushDeviceAction(input: unknown): Promise<{ id?: string; error?: string }> {
  await requireOwner();
  const parsed = pushDeviceSchema.safeParse(input);
  if (!parsed.success) return { error: "This browser gave an address that Orchestra can't send to." };
  const id = await repo.addPushDevice(parsed.data);
  revalidatePath("/settings");
  return { id };
}

export async function removePushDeviceAction(which: { id: string } | { address: string }) {
  await requireOwner();
  await repo.removePushDevice("id" in which ? { id: String(which.id) } : { address: String(which.address) });
  revalidatePath("/settings");
}

export async function saveNotificationSettingsAction(input: unknown): Promise<{ error?: string }> {
  await requireOwner();
  const parsed = notificationSettingsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  await repo.saveNotificationSettings(parsed.data);
  revalidatePath("/settings");
  return {};
}

export async function sendTestNotificationAction(deviceId: string): Promise<{ error: string | null }> {
  await requireOwner();
  try {
    const { error } = await repo.sendTestNotification(deviceId);
    if (error) revalidatePath("/settings");
    return { error };
  } catch (e) {
    if (e instanceof repo.NotFoundError) return { error: e.message };
    throw e;
  }
}

// ---------- agents ----------

export async function createAgentAction(
  _prev: { key?: string; handle?: string; error?: string } | undefined,
  fd: FormData,
): Promise<{ key?: string; handle?: string; error?: string }> {
  const me = await requireOwner();
  const parsed = agentCreateSchema.safeParse({ handle: str(fd, "handle"), display_name: str(fd, "display_name") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the fields" };
  try {
    const { agent, key } = await repo.createAgent(me, parsed.data.handle, parsed.data.display_name);
    revalidatePath("/settings");
    return { key, handle: agent.handle };
  } catch (e) {
    if (e instanceof repo.ValidationError) return { error: e.message };
    throw e;
  }
}

export async function rotateAgentKeyAction(
  _prev: { key?: string; handle?: string; error?: string } | undefined,
  fd: FormData,
): Promise<{ key?: string; handle?: string; error?: string }> {
  const me = await requireOwner();
  const key = await repo.rotateAgentKey(me, str(fd, "id")!);
  revalidatePath("/settings");
  return { key, handle: str(fd, "handle") };
}

export async function saveAgentLimitsAction(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  await requireOwner();
  const parsed = agentLimitsSchema.safeParse({ posts_per_hour: str(fd, "posts_per_hour"), triggers_per_hour: str(fd, "triggers_per_hour") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  await repo.setAgentLimits(str(fd, "id")!, parsed.data);
  revalidatePath("/settings");
  return {};
}

export async function saveAgentTriggerAction(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  await requireOwner();
  const parsed = agentTriggerSchema.safeParse({ trigger_mode: str(fd, "trigger_mode"), webhook_url: str(fd, "webhook_url"), routine_url: str(fd, "routine_url"), routine_token: str(fd, "routine_token") || undefined });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    await repo.setAgentTrigger(str(fd, "id")!, parsed.data);
  } catch (e) {
    if (e instanceof repo.ValidationError) return { error: e.message };
    throw e;
  }
  revalidatePath("/settings");
  return {};
}

/** Shows the signing secret, or replaces it first. */
export async function webhookSecretAction(id: string, replace: boolean): Promise<{ secret: string } | { error: string }> {
  await requireOwner();
  try {
    return { secret: replace ? await repo.rotateWebhookSecret(id) : await repo.getWebhookSecret(id) };
  } catch (e) {
    if (e instanceof repo.ValidationError) return { error: e.message };
    throw e;
  }
}

export type TestResult = Awaited<ReturnType<typeof repo.sendTestTrigger>> | { error: string };

export async function sendTestTriggerAction(id: string): Promise<TestResult> {
  const me = await requireOwner();
  try {
    return await repo.sendTestTrigger(me, id);
  } catch (e) {
    if (e instanceof repo.ValidationError) return { error: e.message };
    throw e;
  }
}

export async function setAgentPausedAction(fd: FormData) {
  await requireOwner();
  await repo.setAgentPaused(str(fd, "id")!, str(fd, "paused") === "true");
  revalidatePath("/settings");
}

export async function setAgentsPausedAction(fd: FormData) {
  await requireOwner();
  await repo.setAgentsPaused(str(fd, "paused") === "true");
  revalidatePath("/settings");
}

export async function revokeAgentKeysAction(fd: FormData) {
  const me = await requireOwner();
  await repo.revokeAgentKeys(me, str(fd, "id")!);
  revalidatePath("/settings");
}

/** The last day an agent's key works. "Take date off" makes it never end. */
export async function saveAgentKeyExpiryAction(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  const me = await requireOwner();
  const parsed = agentKeyExpirySchema.safeParse({ last_day: str(fd, "no_end") ? null : (str(fd, "last_day") ?? "") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    await repo.setAgentKeyExpiry(me, str(fd, "id")!, parsed.data.last_day);
  } catch (e) {
    if (e instanceof repo.ValidationError) return { error: e.message };
    throw e;
  }
  revalidatePath("/settings");
  return {};
}

// ---------- apps that sign in ----------

/** Lets an app in as an agent, or turns it down (no agent). Returns where to send the browser with the answer. */
export async function answerAppAction(query: string, agentId: string | null): Promise<{ url: string } | { error: string }> {
  await requireOwner();
  // Read again from scratch: what the screen showed is not proof of what is sent here.
  const origin = originOf(await headers());
  const read = readAuthorizeRequest(new URLSearchParams(query), origin);
  if (read.kind === "stop") return { error: read.message };
  if (read.kind === "return") return { url: read.url };
  const { client, redirectUri, codeChallenge } = read.request;
  if (agentId === null) return { url: answerUrl(origin, read.request, { error: "access_denied", error_description: "The owner said no" }) };
  try {
    const code = await repo.approveApp({ agentId, clientId: client.id, redirectUri, codeChallenge });
    return { url: answerUrl(origin, read.request, { code }) };
  } catch (e) {
    if (e instanceof repo.ValidationError) return { error: e.message };
    throw e;
  }
}

export async function disconnectAppAction(fd: FormData) {
  await requireOwner();
  await repo.disconnectApp(str(fd, "id")!);
  revalidatePath("/settings");
}

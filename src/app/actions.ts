"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { passwordMatches, requireOwner } from "@/lib/auth";
import * as repo from "@/lib/repo";
import { agentCreateSchema, commentCreateSchema, listCreateSchema, listUpdateSchema, taskCreateSchema, taskUpdateSchema } from "@/lib/schemas";
import { SESSION_COOKIE, SESSION_DAYS, createSessionToken } from "@/lib/session";

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : undefined;
};

// ---------- auth ----------

export async function login(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!process.env.ORCHESTRA_PASSWORD) {
    return { error: "No password is set up yet. Add ORCHESTRA_PASSWORD in Vercel, then redeploy." };
  }
  if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
    return { error: "No database is connected yet. Connect Supabase in Vercel's Storage tab, then redeploy." };
  }
  const h = await headers();
  const ip = (h.get("x-forwarded-for") || "local").split(",")[0].trim();
  if ((await repo.recentFailedLogins(ip)) >= 10) {
    return { error: "Too many tries. Wait 15 minutes and try again." };
  }
  const ok = passwordMatches(str(fd, "password") ?? "");
  await repo.recordLogin(ip, ok);
  if (!ok) return { error: "That password didn't work." };
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" && !process.env.E2E,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
  await repo.getOwner();
  const next = str(fd, "next");
  redirect(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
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

// ---------- agents ----------

export async function createAgentAction(
  _prev: { key?: string; handle?: string; error?: string } | undefined,
  fd: FormData,
): Promise<{ key?: string; handle?: string; error?: string }> {
  await requireOwner();
  const parsed = agentCreateSchema.safeParse({ handle: str(fd, "handle"), display_name: str(fd, "display_name") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the fields" };
  try {
    const { agent, key } = await repo.createAgent(parsed.data.handle, parsed.data.display_name);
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
  await requireOwner();
  const key = await repo.rotateAgentKey(str(fd, "id")!);
  revalidatePath("/settings");
  return { key, handle: str(fd, "handle") };
}

export async function revokeAgentKeysAction(fd: FormData) {
  await requireOwner();
  await repo.revokeAgentKeys(str(fd, "id")!);
  revalidatePath("/settings");
}

import { apiError, json } from "@/lib/api";
import { isCronKey, removeUnfinishedUploads, StorageNotReadyError } from "@/lib/repo";

export const maxDuration = 60;

/** Clears out uploads that were never finished. The database calls this every night (scripts/schedule.mjs). */
export async function POST(req: Request) {
  const key = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!key || !(await isCronKey(key))) return apiError(401, "unauthorized", "This endpoint is only for Orchestra's own cleanup job.");
  try {
    return json(await removeUnfinishedUploads());
  } catch (e) {
    if (e instanceof StorageNotReadyError) return apiError(503, "storage_not_ready", e.message);
    throw e;
  }
}

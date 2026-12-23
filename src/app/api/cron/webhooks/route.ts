import { apiError, json } from "@/lib/api";
import { deliverDueWebhooks, isCronKey } from "@/lib/repo";

export const maxDuration = 60;

/** Retries webhooks. The database calls this every minute when something is due (scripts/schedule.mjs). */
export async function POST(req: Request) {
  const key = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!key || !(await isCronKey(key))) return apiError(401, "unauthorized", "This endpoint is only for Orchestra's own retry job.");
  return json(await deliverDueWebhooks());
}

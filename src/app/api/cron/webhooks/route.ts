import { apiError, json } from "@/lib/api";
import { deliverDueWebhooks, isCronKey, sendDueNotifications } from "@/lib/repo";

export const maxDuration = 60;

/** Retries webhooks, and sends notifications that waited for quiet hours to end or failed. The database calls this every minute when something is due (scripts/schedule.mjs). */
export async function POST(req: Request) {
  const key = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!key || !(await isCronKey(key))) return apiError(401, "unauthorized", "This endpoint is only for Orchestra's own retry job.");
  const webhooks = await deliverDueWebhooks();
  // Second, because a webhook that just failed for good makes one.
  return json({ ...webhooks, notifications: await sendDueNotifications() });
}

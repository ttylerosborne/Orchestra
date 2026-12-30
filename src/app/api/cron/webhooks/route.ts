import { apiError, json } from "@/lib/api";
import { deliverDueWebhooks, isCronKey, sendDueNotifications } from "@/lib/repo";

export const maxDuration = 60;

/** Retries webhooks, and sends notifications that waited for quiet hours to end or failed. The database calls this every minute when something is due (scripts/schedule.mjs). */
export async function POST(req: Request) {
  const key = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!key || !(await isCronKey(key))) return apiError(401, "unauthorized", "This endpoint is only for Orchestra's own retry job.");
  // Side by side, so slow or broken webhooks never hold up a notification. One that a webhook causes here is sent after the response.
  const [webhooks, notifications] = await Promise.allSettled([deliverDueWebhooks(), sendDueNotifications()]);
  if (webhooks.status === "rejected") throw webhooks.reason;
  if (notifications.status === "rejected") throw notifications.reason;
  return json({ ...webhooks.value, notifications: notifications.value });
}

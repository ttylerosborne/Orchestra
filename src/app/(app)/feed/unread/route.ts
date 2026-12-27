import { json } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { unreadSummary } from "@/lib/repo";

/** For the count next to Feed in the navigation. Agents and other clients use agent_replies in /api/v1/today. */
export async function GET() {
  await requireOwner();
  return json(await unreadSummary());
}

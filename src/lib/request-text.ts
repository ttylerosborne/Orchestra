import type { Activity } from "@/lib/repo";
import type { RequestKind } from "@/lib/schemas";

export const KIND_LABEL: Record<RequestKind, string> = { decide: "Decide", review: "Review", answer: "Answer" };

/** A history line for a question to Tyler. */
export function describeRequest(a: Pick<Activity, "action" | "changes">): string {
  if (a.action === "created") return "asked Tyler a question";
  if (a.changes.status?.to === "answered") return `answered "${a.changes.answer?.to}"`;
  if (a.changes.status?.to === "withdrawn") return "withdrew a question";
  return "updated a question";
}

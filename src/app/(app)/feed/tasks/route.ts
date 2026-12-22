import { json } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { suggestTasks } from "@/lib/repo";

/** Suggestions for the composer's # picker. */
export async function GET(req: Request) {
  await requireOwner();
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  return json({ tasks: await suggestTasks(q) });
}

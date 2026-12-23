import { json } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { suggestDocs, suggestTasks } from "@/lib/repo";

/** Suggestions for the # and [[ pickers. Agents search with GET /api/v1/tasks and /api/v1/docs instead. */
export async function GET(req: Request) {
  await requireOwner();
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  const [tasks, docs] = await Promise.all([suggestTasks(q), suggestDocs(q)]);
  return json({ tasks, docs });
}

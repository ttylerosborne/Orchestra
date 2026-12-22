import { json } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { threadQuerySchema } from "@/lib/schemas";
import { feedPage } from "../view";

/** The feed screen polls this. Agents and other clients use /api/v1/threads. */
export async function GET(req: Request) {
  await requireOwner();
  const { before } = threadQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await feedPage(before));
}

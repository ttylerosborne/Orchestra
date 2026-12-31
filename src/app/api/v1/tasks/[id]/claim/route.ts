import { json, withAgent } from "@/lib/api";
import { claimTask } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withAgent<Ctx>(async (_req, actor, { params }) => json({ task: await claimTask(actor, (await params).id, "api") }));

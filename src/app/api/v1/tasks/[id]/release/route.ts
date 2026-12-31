import { json, withAgent } from "@/lib/api";
import { releaseTask } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withAgent<Ctx>(async (_req, actor, { params }) => json({ task: await releaseTask(actor, (await params).id, "api") }));

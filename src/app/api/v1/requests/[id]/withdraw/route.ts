import { json, withAgent } from "@/lib/api";
import { withdrawRequest } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withAgent<Ctx>(async (_req, actor, { params }) => json({ request: await withdrawRequest(actor, (await params).id, "api") }));

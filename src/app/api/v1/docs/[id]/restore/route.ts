import { json, withAgent } from "@/lib/api";
import { restoreDoc } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withAgent<Ctx>(async (_req, actor, { params }) => json({ doc: await restoreDoc(actor, (await params).id, "api") }));

import { json, withAgent } from "@/lib/api";
import { getRequest } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => json({ request: await getRequest((await params).id) }));

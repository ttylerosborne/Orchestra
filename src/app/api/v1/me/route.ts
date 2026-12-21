import { json, publicActor, withAgent } from "@/lib/api";

export const GET = withAgent(async (_req, actor) => json({ actor: publicActor(actor) }));

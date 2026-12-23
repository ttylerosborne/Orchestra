import { json, withAgent } from "@/lib/api";
import { getUsage } from "@/lib/repo";

export const GET = withAgent(async () => json({ usage: await getUsage() }));

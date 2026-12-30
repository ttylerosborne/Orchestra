import { json, withAgent } from "@/lib/api";
import { getHealth } from "@/lib/repo";

export const GET = withAgent(async () => json({ health: await getHealth() }));

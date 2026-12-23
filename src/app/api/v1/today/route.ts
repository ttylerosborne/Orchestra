import { json, withAgent } from "@/lib/api";
import { todayView } from "@/lib/repo";

export const GET = withAgent(async () => json(await todayView()));

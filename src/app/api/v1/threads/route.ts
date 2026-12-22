import { json, withAgent } from "@/lib/api";
import { listThreads } from "@/lib/repo";
import { threadQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req) => {
  const q = threadQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await listThreads(q));
});

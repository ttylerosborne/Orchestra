import { json, publicActor, withAgent } from "@/lib/api";
import { getOwner, listAgents } from "@/lib/repo";

export const GET = withAgent(async () => {
  const [owner, agents] = await Promise.all([getOwner(), listAgents()]);
  const actors = [{ ...owner, last_used_at: null }, ...agents];
  return json({ actors: actors.map((a) => ({ ...publicActor(a), active: a.active, last_used_at: a.last_used_at })) });
});

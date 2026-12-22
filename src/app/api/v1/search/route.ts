import { json, withAgent } from "@/lib/api";
import { search } from "@/lib/repo";
import { searchQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req) => {
  const query = searchQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await search(query));
});

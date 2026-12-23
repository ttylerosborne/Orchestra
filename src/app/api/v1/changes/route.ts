import { json, withAgent } from "@/lib/api";
import { listChanges } from "@/lib/repo";
import { changesQuerySchema } from "@/lib/schemas";

export const GET = withAgent(async (req) =>
  json(await listChanges(changesQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams)))),
);

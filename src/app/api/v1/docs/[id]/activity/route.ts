import { z } from "zod";
import { json, withAgent } from "@/lib/api";
import { getDoc, listActivity } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

// Every edit carries the whole old and new body, so the default page is small.
const querySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });

export const GET = withAgent<Ctx>(async (req, _actor, { params }) => {
  const { limit } = querySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const doc = await getDoc((await params).id, { includeDeleted: true });
  return json({ activity: await listActivity([doc.id], limit) });
});

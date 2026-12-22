import { json, readJson, withAgent } from "@/lib/api";
import { saveDocBody } from "@/lib/repo";
import { docBodySchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

/** Autosave for editors. */
export const PUT = withAgent<Ctx>(async (req, actor, { params }) => {
  const input = docBodySchema.parse(await readJson(req));
  return json(await saveDocBody(actor, (await params).id, input, "api"));
});

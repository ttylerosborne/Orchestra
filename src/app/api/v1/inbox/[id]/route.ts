import { json, readJson, withAgent } from "@/lib/api";
import { acknowledgeMention } from "@/lib/repo";
import { mentionAckSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withAgent<Ctx>(async (req, actor, { params }) => {
  const { status } = mentionAckSchema.parse(await readJson(req));
  return json({ mention: await acknowledgeMention(actor, (await params).id, status, "api") });
});

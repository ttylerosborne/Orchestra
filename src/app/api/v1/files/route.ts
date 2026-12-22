import { json, readJson, withAgent } from "@/lib/api";
import { finishUpload } from "@/lib/repo";
import { uploadFinishSchema } from "@/lib/schemas";

export const POST = withAgent(async (req, actor) => {
  const { upload_token } = uploadFinishSchema.parse(await readJson(req));
  return json({ file: await finishUpload(actor, upload_token, "api") }, 201);
});

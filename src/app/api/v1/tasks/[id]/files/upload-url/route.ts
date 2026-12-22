import { json, readJson, withAgent } from "@/lib/api";
import { startUpload } from "@/lib/repo";
import { uploadStartSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withAgent<Ctx>(async (req, actor, { params }) => {
  const input = uploadStartSchema.parse(await readJson(req));
  const { upload, upload_token } = await startUpload(actor, { type: "task", id: (await params).id }, input);
  return json({ upload: { ...upload, url: new URL(upload.url, req.url).toString() }, upload_token });
});

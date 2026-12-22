import { json, withAgent } from "@/lib/api";
import { FileRefusedError, listFiles, uploadFile, ValidationError } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

// Vercel refuses request bodies over 4.5 MB before they get here.
const MAX_DIRECT_BYTES = 4 * 1024 * 1024;

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) =>
  json({ files: await listFiles({ type: "task", id: (await params).id }) }),
);

export const POST = withAgent<Ctx>(async (req, actor, { params }) => {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    throw new ValidationError('Send a multipart form with the file in a field named "file".');
  }
  if (file.size > MAX_DIRECT_BYTES) {
    throw new FileRefusedError(413, "file_too_large", "One-step uploads stop at 4 MB. For files up to 10 MB, start with POST /api/v1/tasks/:id/files/upload-url.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const owner = { type: "task" as const, id: (await params).id };
  return json({ file: await uploadFile(actor, owner, { filename: file.name, bytes }, "api") }, 201);
});

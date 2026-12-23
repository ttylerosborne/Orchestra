// The three "files on a ..." endpoints, the same for every kind of thing that can hold files.
import { json, readJson, withAgent } from "./api";
import { FileRefusedError, listFilesPage, startUpload, uploadFile, ValidationError, type FileOwner } from "./repo";
import { pageQuerySchema, uploadStartSchema } from "./schemas";

type Ctx = { params: Promise<{ id: string }> };

// Vercel refuses request bodies over 4.5 MB before they get here.
const MAX_DIRECT_BYTES = 4 * 1024 * 1024;

export function fileRoutes(type: FileOwner["type"]) {
  const list = withAgent<Ctx>(async (req, _actor, { params }) => {
    const page = pageQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
    const { rows, next_cursor } = await listFilesPage({ type, id: (await params).id }, page);
    return json({ files: rows, next_cursor });
  });

  const attach = withAgent<Ctx>(async (req, actor, { params }) => {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) {
      throw new ValidationError('Send a multipart form with the file in a field named "file".');
    }
    if (file.size > MAX_DIRECT_BYTES) {
      throw new FileRefusedError(413, "file_too_large", `One-step uploads stop at 4 MB. For files up to 10 MB, start with POST /api/v1/${type}s/:id/files/upload-url.`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    return json({ file: await uploadFile(actor, { type, id: (await params).id }, { filename: file.name, bytes }, "api") }, 201);
  });

  const start = withAgent<Ctx>(async (req, actor, { params }) => {
    const input = uploadStartSchema.parse(await readJson(req));
    const { upload, upload_token } = await startUpload(actor, { type, id: (await params).id }, input);
    return json({ upload: { ...upload, url: new URL(upload.url, req.url).toString() }, upload_token });
  });

  return { list, attach, start };
}

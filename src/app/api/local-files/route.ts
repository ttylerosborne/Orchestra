// Stands in for Supabase Storage's signed links in local work and tests. Always 404 on Vercel.
import { MAX_FILE_BYTES } from "@/lib/file-types";
import { fileStore } from "@/lib/storage";
import { LOCAL_LINK, LocalStore, type LocalLink } from "@/lib/storage/local";
import { readToken } from "@/lib/signed";

const gone = () => new Response("Not found", { status: 404 });

async function open(req: Request, op: LocalLink["op"]) {
  if (!process.env.LOCAL_FILES_DIR || process.env.VERCEL) return null;
  const store = fileStore();
  const link = await readToken<LocalLink>(LOCAL_LINK, new URL(req.url).searchParams.get("token") ?? "");
  return store instanceof LocalStore && link?.op === op ? { store, link } : null;
}

export async function PUT(req: Request) {
  const found = await open(req, "put");
  if (!found) return gone();
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_FILE_BYTES) return new Response("Too large", { status: 413 });
  if (await found.store.read(found.link.path)) return new Response("Already uploaded", { status: 409 });
  await found.store.put(found.link.path, bytes);
  return Response.json({ ok: true });
}

export async function GET(req: Request) {
  const found = await open(req, "get");
  const bytes = found && (await found.store.read(found.link.path));
  if (!bytes) return gone();
  const { mime, downloadAs } = found.link;
  return new Response(bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      "content-type": mime,
      "x-content-type-options": "nosniff",
      "content-disposition": downloadAs ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadAs)}` : "inline",
    },
  });
}

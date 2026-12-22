import { requireOwner } from "@/lib/auth";
import { fileDownloadUrl, NotFoundError } from "@/lib/repo";

/** Opens a file for the signed-in owner. Agents use /api/v1/files/:id/content. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const download = new URL(req.url).searchParams.has("download");
  try {
    const url = await fileDownloadUrl((await params).id, { download });
    return new Response(null, { status: 302, headers: { location: url, "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof NotFoundError) return new Response("That file isn't here anymore.", { status: 404 });
    throw e;
  }
}

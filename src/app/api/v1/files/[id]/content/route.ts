import { withAgent } from "@/lib/api";
import { fileDownloadUrl } from "@/lib/repo";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAgent<Ctx>(async (_req, _actor, { params }) => {
  const url = await fileDownloadUrl((await params).id, { download: true });
  return new Response(null, { status: 302, headers: { location: url, "cache-control": "no-store" } });
});

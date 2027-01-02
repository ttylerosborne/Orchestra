import { json } from "@/lib/api";
import { originOf, resourceMetadata } from "@/lib/oauth";

/** Tells an app that was refused by the MCP server where to sign in (RFC 9728). */
export async function GET(req: Request) {
  return json(resourceMetadata(originOf(req.headers)));
}

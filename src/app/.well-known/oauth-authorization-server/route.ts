import { json } from "@/lib/api";
import { originOf, serverMetadata } from "@/lib/oauth";

/** Where to register, ask for approval and get tokens (RFC 8414). */
export async function GET(req: Request) {
  return json(serverMetadata(originOf(req.headers)));
}

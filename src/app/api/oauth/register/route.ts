import { z } from "zod";
import { json } from "@/lib/api";
import { clientForRedirects } from "@/lib/oauth";

const schema = z.object({ redirect_uris: z.array(z.string().max(2000)).min(1).max(10), client_name: z.string().max(200).optional() });

/** An app introduces itself (RFC 7591). Open to anyone, so it stores nothing: see OAUTH_CLIENTS. */
export async function POST(req: Request) {
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return json({ error: "invalid_client_metadata", error_description: "Send JSON with redirect_uris" }, 400);
  const client = clientForRedirects(body.data.redirect_uris);
  if (!client) return json({ error: "invalid_redirect_uri", error_description: "Orchestra doesn't know this address, so it can't send anyone there" }, 400);
  return json(
    {
      client_id: client.id,
      client_name: body.data.client_name ?? client.name,
      redirect_uris: body.data.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
  );
}

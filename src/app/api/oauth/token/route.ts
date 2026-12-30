import { after } from "next/server";
import { json } from "@/lib/api";
import { isOurResource, oauthClient, originOf } from "@/lib/oauth";
import { ACCESS_TOKEN_SECONDS, exchangeCode, logError, refreshTokens, type TokenPair } from "@/lib/repo";

const refuse = (error: string, error_description: string) => json({ error, error_description }, 400);

/** Trades a code or a refresh token for new tokens. Errors have the shape OAuth asks for, not the one of the REST API. */
export async function POST(req: Request) {
  try {
    const form = new URLSearchParams(await req.text());
    const grantType = form.get("grant_type");
    if (!grantType) return refuse("invalid_request", "Send grant_type as a form field");
    const client = oauthClient(form.get("client_id"));
    if (!client) return refuse("invalid_client", "Unknown client_id");
    if (!isOurResource(form.get("resource"), originOf(req.headers))) return refuse("invalid_target", "Unknown resource");

    let tokens: TokenPair | null;
    if (grantType === "authorization_code") {
      const code = form.get("code");
      const verifier = form.get("code_verifier");
      if (!code || !verifier) return refuse("invalid_request", "code and code_verifier are required");
      tokens = await exchangeCode({ code, clientId: client.id, redirectUri: form.get("redirect_uri"), verifier });
    } else if (grantType === "refresh_token") {
      const refreshToken = form.get("refresh_token");
      if (!refreshToken) return refuse("invalid_request", "refresh_token is required");
      tokens = await refreshTokens({ refreshToken, clientId: client.id });
    } else {
      return refuse("unsupported_grant_type", "Use authorization_code or refresh_token");
    }
    if (!tokens) return refuse("invalid_grant", "This code or token is wrong, expired, already used or disconnected");
    return json({ ...tokens, token_type: "Bearer", expires_in: ACCESS_TOKEN_SECONDS });
  } catch (e) {
    console.error(e);
    after(() => logError(e, { source: "api", route: "POST /api/oauth/token", actor: null }));
    return json({ error: "server_error", error_description: "Something went wrong" }, 500);
  }
}

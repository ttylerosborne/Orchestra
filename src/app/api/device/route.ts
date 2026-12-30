// Tyler signing in and out on a device of his own, like the iPhone app. Not under /api/v1, because no agent key may do this.
// docs/owner-devices.md describes it.
import { apiError, bearer, json, readJson, withOwnerDevice } from "@/lib/api";
import { signIn } from "@/lib/auth";
import { knownFailure } from "@/lib/failure";
import { addOwnerDevice, revokeOwnerDevice } from "@/lib/repo";
import { deviceSignInSchema } from "@/lib/schemas";

/** Exchanges the password for a token that stays good until it is revoked. */
export async function POST(req: Request) {
  // An agent has no business here, whatever password it has come across.
  if (bearer(req)) return apiError(400, "invalid_request", "Send the password only, without a key");
  let input;
  try {
    input = deviceSignInSchema.parse(await readJson(req));
  } catch (e) {
    const known = knownFailure(e);
    if (!known) throw e;
    return apiError(known.status, known.code, known.message, known.details);
  }
  const result = await signIn(req.headers, input.password);
  if ("error" in result) return apiError(result.status, result.code, result.error);
  const { device, token } = await addOwnerDevice(input.name);
  return json({ token, device }, 201);
}

/** Signs this device out for good. */
export const DELETE = withOwnerDevice(async (deviceId) => {
  await revokeOwnerDevice(deviceId);
  return new Response(null, { status: 204 });
});

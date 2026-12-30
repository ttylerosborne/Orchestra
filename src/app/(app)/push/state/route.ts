import { json, readJson } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { pushDeviceStates, pushPublicKey } from "@/lib/repo";
import { pushStateSchema } from "@/lib/schemas";

/** What a browser asks when Orchestra opens, to notice that its notifications stopped. A POST, because the addresses are private. */
export async function POST(req: Request) {
  await requireOwner();
  const { addresses } = pushStateSchema.parse(await readJson(req));
  const [states, publicKey] = await Promise.all([pushDeviceStates(addresses), pushPublicKey()]);
  return json({ states, publicKey });
}

import { json, readJson } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { renewPushDevice } from "@/lib/repo";
import { pushRenewSchema } from "@/lib/schemas";

/** A device got a new address from its browser. A route and not a server action, because public/sw.js calls it too. */
export async function POST(req: Request) {
  await requireOwner();
  return json({ on: await renewPushDevice(pushRenewSchema.parse(await readJson(req))) });
}

import { json, readJson } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { pushState } from "@/lib/repo";
import { pushStateSchema } from "@/lib/schemas";

/** What a browser asks when Orchestra opens, to notice that its notifications stopped. A POST, because an address is private. */
export async function POST(req: Request) {
  await requireOwner();
  return json(await pushState(pushStateSchema.parse(await readJson(req))));
}

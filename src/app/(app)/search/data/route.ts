import { NextResponse } from "next/server";
import { json } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { searchQuerySchema } from "@/lib/schemas";
import { searchView } from "../view";

/** The search screen calls this as Tyler types. Agents and other clients use /api/v1/search. */
export async function GET(req: Request) {
  await requireOwner();
  const query = searchQuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!query.success) return NextResponse.json({ error: "bad search" }, { status: 400 });
  return json(await searchView(query.data));
}

import { SearchScreen } from "@/components/Search";
import { requireOwner } from "@/lib/auth";
import { SEARCH_TYPES, searchQuerySchema, type SearchType } from "@/lib/schemas";
import { searchView } from "./view";

export const metadata = { title: "Search" };

type Params = Record<string, string | string[] | undefined>;

/** /search?q=words&type=comment&all=1. The address always matches what is on screen, so it can be reloaded or saved. */
export default async function SearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireOwner();
  const params = await searchParams;
  const one = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : "");
  const q = one("q").trim().slice(0, 200);
  const type = (SEARCH_TYPES as readonly string[]).includes(one("type")) ? (one("type") as SearchType) : "all";
  const everything = one("all") === "1";
  const query = searchQuerySchema.safeParse({
    q,
    ...(type === "all" ? {} : { type }),
    include_done: String(everything),
    include_archived: String(everything),
  });
  const initial = query.success ? await searchView(query.data) : null;
  return <SearchScreen start={{ q, type, everything }} initial={initial} />;
}

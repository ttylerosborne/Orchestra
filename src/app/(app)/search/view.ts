import "server-only";
import { formatTimestamp } from "@/lib/dates";
import { search, type SearchResponse, type SearchResult } from "@/lib/repo";
import type { SearchQuery } from "@/lib/schemas";

// Times are formatted here because the owner's time zone is a server setting.
export type SearchItem = SearchResult & { when: string };
export type SearchView = Omit<SearchResponse, "results"> & { results: SearchItem[] };

export async function searchView(query: SearchQuery): Promise<SearchView> {
  const found = await search(query);
  return { ...found, results: found.results.map((r) => ({ ...r, when: formatTimestamp(r.at) })) };
}

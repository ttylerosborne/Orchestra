import { Feed } from "@/components/Feed";
import { listAgents } from "@/lib/repo";
import { feedPage, feedPageWith } from "./view";

export const metadata = { title: "Feed" };

/** /feed?message=<id> opens on that message, which is how a search result links here. */
export default async function FeedPage({ searchParams }: { searchParams: Promise<{ message?: string | string[] }> }) {
  const { message } = await searchParams;
  const wanted = typeof message === "string" && /^[0-9a-f-]{36}$/i.test(message) ? message : undefined;
  const [{ page, found }, agents] = await Promise.all([
    wanted ? feedPageWith(wanted) : feedPage().then((newest) => ({ page: newest, found: false })),
    listAgents(),
  ]);
  // The key makes Feed start over when only ?message changes.
  return <Feed key={wanted} initial={page} focus={found ? wanted : undefined} agents={agents.filter((a) => a.active).map((a) => ({ handle: a.handle, name: a.display_name }))} />;
}

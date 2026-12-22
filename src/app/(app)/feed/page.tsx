import { Feed } from "@/components/Feed";
import { listAgents } from "@/lib/repo";
import { feedPage } from "./view";

export const metadata = { title: "Feed" };

export default async function FeedPage() {
  const [page, agents] = await Promise.all([feedPage(), listAgents()]);
  return <Feed initial={page} agents={agents.filter((a) => a.active).map((a) => ({ handle: a.handle, name: a.display_name }))} />;
}

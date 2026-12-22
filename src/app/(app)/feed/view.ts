import "server-only";
import { formatTimestamp } from "@/lib/dates";
import { listThreads, type Message } from "@/lib/repo";

// Times are formatted here because the owner's time zone is a server setting.
export type FeedMessage = Pick<Message, "id" | "body_md" | "author" | "mentions"> & { when: string };
export type FeedThread = { message: FeedMessage; replies: FeedMessage[]; last_activity_at: string };
export type FeedPage = { threads: FeedThread[]; next_cursor: string | null };

const view = ({ id, body_md, author, mentions, created_at }: Message): FeedMessage => ({
  id,
  body_md,
  author,
  mentions,
  when: formatTimestamp(created_at),
});

export async function feedPage(before?: string): Promise<FeedPage> {
  const { threads, next_cursor } = await listThreads({ before, limit: 20 });
  return {
    threads: threads.map((t) => ({ message: view(t.message), replies: t.replies.map(view), last_activity_at: t.last_activity_at })),
    next_cursor,
  };
}

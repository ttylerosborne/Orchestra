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

const MAX_PAGES_BACK = 25;

/**
 * The feed from the newest thread back to the one that holds this message, for a link from search.
 * An unknown message, or one more than 500 threads back, gets the ordinary newest page.
 */
export async function feedPageWith(messageId: string): Promise<{ page: FeedPage; found: boolean }> {
  const first = await feedPage();
  const holds = (page: FeedPage) => page.threads.some((t) => t.message.id === messageId || t.replies.some((r) => r.id === messageId));
  let all = first;
  for (let pages = 1; !holds(all) && all.next_cursor && pages < MAX_PAGES_BACK; pages++) {
    const older = await feedPage(all.next_cursor);
    all = { threads: [...older.threads, ...all.threads], next_cursor: older.next_cursor };
  }
  return holds(all) ? { page: all, found: true } : { page: first, found: false };
}

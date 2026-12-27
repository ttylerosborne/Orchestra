import "server-only";
import { formatTimestamp } from "@/lib/dates";
import { parseRefs, refKey, type Ref, type RefMap } from "@/lib/refs";
import { findTargets, listThreads, unreadReplyIds, type Message } from "@/lib/repo";

// Times are formatted here because the owner's time zone is a server setting.
export type FeedMessage = Pick<Message, "id" | "body_md" | "author" | "mentions"> & { when: string; refs: RefMap; unread: boolean };
export type FeedThread = { message: FeedMessage; replies: FeedMessage[]; last_activity_at: string };
/** unread holds every agent reply Tyler hasn't read, also the ones that are not on this page. */
export type FeedPage = { threads: FeedThread[]; next_cursor: string | null; unread: string[] };

// The open feed asks for the same messages every few seconds, and a message never changes, so each is parsed once.
const parsed = new Map<string, Ref[]>();
const MAX_PARSED = 5000;

function refsIn({ id, body_md }: Message): Ref[] {
  const known = parsed.get(id);
  if (known) return known;
  const refs = parseRefs(body_md);
  if (parsed.size >= MAX_PARSED) parsed.clear();
  parsed.set(id, refs);
  return refs;
}

const view = (m: Message, known: RefMap, unread: Set<string>): FeedMessage => ({
  id: m.id,
  body_md: m.body_md,
  author: m.author,
  mentions: m.mentions,
  when: formatTimestamp(m.created_at),
  unread: unread.has(m.id),
  refs: Object.fromEntries(refsIn(m).map(refKey).filter((key) => Object.hasOwn(known, key)).map((key) => [key, known[key]])),
});

export async function feedPage(before?: string): Promise<FeedPage> {
  const { threads, next_cursor } = await listThreads({ before, limit: 20 });
  const messages = threads.flatMap((t) => [t.message, ...t.replies]);
  const [refs, unread] = await Promise.all([findTargets(messages.flatMap(refsIn)), unreadReplyIds()]);
  const isUnread = new Set(unread);
  return {
    threads: threads.map((t) => ({ message: view(t.message, refs, isUnread), replies: t.replies.map((r) => view(r, refs, isUnread)), last_activity_at: t.last_activity_at })),
    next_cursor,
    unread,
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
    all = { threads: [...older.threads, ...all.threads], next_cursor: older.next_cursor, unread: older.unread };
  }
  return holds(all) ? { page: all, found: true } : { page: first, found: false };
}

import { CommandPalette } from "@/components/CommandPalette";
import { KeepNotifications } from "@/components/KeepNotifications";
import { NoticeProvider } from "@/components/Notice";
import { Sidebar, TabBar } from "@/components/Nav";
import { PullToRefresh } from "@/components/PullToRefresh";
import { UnreadProvider } from "@/components/UnreadReplies";
import { requireOwner } from "@/lib/auth";
import { listLists, unreadSummary } from "@/lib/repo";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const [lists, unread] = await Promise.all([listLists(), unreadSummary()]);
  return (
    <UnreadProvider initial={unread}>
      <NoticeProvider>
        <div className="flex min-h-dvh md:pl-[var(--safe-left)] md:pr-[var(--safe-right)]">
          <Sidebar lists={lists} />
          <main className="min-w-0 flex-1 pb-[calc(6rem+var(--safe-bottom))] pl-[max(1rem,var(--safe-left))] pr-[max(1rem,var(--safe-right))] pt-[calc(1rem+var(--safe-top))] md:p-6">
            {/* On the Mac the page is one big white card on the lilac ground. On a phone it sits on the lilac itself. */}
            <div className="md:min-h-full md:rounded-[28px] md:border-2 md:border-ink md:bg-white md:px-10 md:py-8 md:shadow-[6px_6px_0_var(--color-ink)]">
              <div id="content" className="mx-auto max-w-3xl outline-none">
                <KeepNotifications />
                {children}
              </div>
            </div>
          </main>
          <TabBar />
          <PullToRefresh />
          <CommandPalette lists={lists.map((l) => ({ id: l.id, name: l.name }))} />
        </div>
      </NoticeProvider>
    </UnreadProvider>
  );
}

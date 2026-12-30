import { CommandPalette } from "@/components/CommandPalette";
import { KeepNotifications } from "@/components/KeepNotifications";
import { NoticeProvider } from "@/components/Notice";
import { Sidebar, TabBar } from "@/components/Nav";
import { UnreadProvider } from "@/components/UnreadReplies";
import { requireOwner } from "@/lib/auth";
import { listLists, unreadSummary } from "@/lib/repo";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const [lists, unread] = await Promise.all([listLists(), unreadSummary()]);
  return (
    <UnreadProvider initial={unread}>
      <NoticeProvider>
        <div className="flex min-h-dvh">
          <Sidebar lists={lists} />
          <main className="min-w-0 flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))] md:p-6">
            {/* On the Mac the page is one big white card on the lilac ground. On a phone it sits on the lilac itself. */}
            <div className="md:min-h-full md:rounded-[28px] md:border-2 md:border-ink md:bg-white md:px-10 md:py-8 md:shadow-[6px_6px_0_var(--color-ink)]">
              <div className="mx-auto max-w-3xl">
                <KeepNotifications />
                {children}
              </div>
            </div>
          </main>
          <TabBar />
          <CommandPalette lists={lists.map((l) => ({ id: l.id, name: l.name }))} />
        </div>
      </NoticeProvider>
    </UnreadProvider>
  );
}

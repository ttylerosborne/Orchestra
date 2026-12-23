import { CommandPalette } from "@/components/CommandPalette";
import { Sidebar, TabBar } from "@/components/Nav";
import { requireOwner } from "@/lib/auth";
import { listLists } from "@/lib/repo";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const lists = await listLists();
  return (
    <div className="flex min-h-dvh">
      <Sidebar lists={lists} />
      <main className="min-w-0 flex-1 px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))] md:px-10 md:pb-10 md:pt-8">
        <div className="mx-auto max-w-3xl">{children}</div>
      </main>
      <TabBar />
      <CommandPalette lists={lists.map((l) => ({ id: l.id, name: l.name }))} />
    </div>
  );
}

import Link from "next/link";
import { SettingsLink } from "@/components/Nav";
import { NeedsMeBanner } from "@/components/NeedsMeBanner";
import { QuickAdd } from "@/components/QuickAdd";
import { TaskRow } from "@/components/TaskRow";
import { KeepFresh } from "@/components/UnreadReplies";
import { requireOwner } from "@/lib/auth";
import { formatTimestamp, todayInOwnerTz } from "@/lib/dates";
import { listLists, todayView, type Message, type Task } from "@/lib/repo";

export const metadata = { title: "Today" };

function Section({ title, tasks, today, testId }: { title: string; tasks: Task[]; today: string; testId: string }) {
  if (!tasks.length) return null;
  return (
    <section className="mt-6" data-testid={testId}>
      <h2 className="section-title">
        {title} <span className="font-normal text-zinc-400">{tasks.length}</span>
      </h2>
      <ul>
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} today={today} showList />
        ))}
      </ul>
    </section>
  );
}

const REPLIES_SHOWN = 10;

function AgentReplies({ messages }: { messages: Message[] }) {
  if (!messages.length) return null;
  return (
    <section className="mt-6" data-testid="section-agent-replies">
      <h2 className="section-title">
        Agent replies <span className="font-normal text-zinc-400">{messages.length}</span>
      </h2>
      <ul>
        {messages.slice(0, REPLIES_SHOWN).map((m) => (
          <li key={m.id}>
            <Link href={`/feed?message=${m.id}`} prefetch={false} className="block rounded-lg px-2 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-900">
              <span className="text-sm font-medium text-violet-600 dark:text-violet-400">{m.author.display_name}</span>{" "}
              <span className="text-xs text-zinc-500">{formatTimestamp(m.created_at)}</span>
              <span className="line-clamp-2 break-words text-sm">{m.body_md}</span>
            </Link>
          </li>
        ))}
      </ul>
      {messages.length > REPLIES_SHOWN && (
        <Link href="/feed" className="tap px-2 text-sm text-zinc-500 underline">
          See all in the feed
        </Link>
      )}
    </section>
  );
}

export default async function TodayPage() {
  await requireOwner();
  const today = todayInOwnerTz();
  const [view, lists] = await Promise.all([todayView(today), listLists()]);
  const empty = !view.agent_replies.length && !view.overdue.length && !view.due_today.length && !view.doing.length && !view.waiting.length;
  const heading = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  return (
    <div>
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Today</h1>
          <p className="text-sm text-zinc-500">{heading}</p>
        </div>
        <SettingsLink />
      </div>
      <div className="mt-4">
        <QuickAdd placeholder={lists.length ? `Add to ${lists[0].name}` : "Add a task to Inbox"} />
      </div>
      <NeedsMeBanner />
      <KeepFresh shown={{ count: view.agent_replies.length, newest: view.agent_replies.at(-1)?.id ?? null }} />
      <AgentReplies messages={view.agent_replies} />
      <Section title="Overdue" tasks={view.overdue} today={today} testId="section-overdue" />
      <Section title="Due today" tasks={view.due_today} today={today} testId="section-due-today" />
      <Section title="Doing" tasks={view.doing} today={today} testId="section-doing" />
      <Section title="Waiting" tasks={view.waiting} today={today} testId="section-waiting" />
      {empty && (
        <p className="mt-10 text-center text-sm text-zinc-500">
          Nothing due and nothing in progress. Open a <Link href="/lists" className="underline">list</Link> to plan.
        </p>
      )}
    </div>
  );
}

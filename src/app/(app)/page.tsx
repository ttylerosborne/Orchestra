import Link from "next/link";
import { QuickAdd } from "@/components/QuickAdd";
import { TaskRow } from "@/components/TaskRow";
import { todayInOwnerTz } from "@/lib/dates";
import { listLists, todayView, type Task } from "@/lib/repo";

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

export default async function TodayPage() {
  const today = todayInOwnerTz();
  const [view, lists] = await Promise.all([todayView(today), listLists()]);
  const empty = !view.overdue.length && !view.due_today.length && !view.doing.length && !view.waiting.length;
  const heading = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Today</h1>
      <p className="text-sm text-zinc-500">{heading}</p>
      <div className="mt-4">
        <QuickAdd placeholder={lists.length ? `Add to ${lists[0].name}` : "Add a task to Inbox"} />
      </div>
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

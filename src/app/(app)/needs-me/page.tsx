import { AnsweredRequests, OpenRequests } from "@/components/Requests";
import { KeepFresh } from "@/components/UnreadReplies";
import { requireOwner } from "@/lib/auth";
import { listRequests, recentAnswers, resolveRefs, unreadSummary } from "@/lib/repo";
import { KIND_LABEL } from "@/lib/request-text";
import { REQUEST_KINDS } from "@/lib/schemas";

export const metadata = { title: "Needs me" };

const MAX_SHOWN = 200;

export default async function NeedsMePage() {
  await requireOwner();
  // The summary first: a question that arrives in between then makes the page load again, instead of being missed.
  const { open_requests, newest_request } = await unreadSummary();
  const [{ rows: open }, answered] = await Promise.all([listRequests({ statuses: ["open"], limit: MAX_SHOWN }), recentAnswers()]);
  const refs = await resolveRefs([...open, ...answered].map((r) => r.question));
  return (
    <div>
      <KeepFresh shown={{ open_requests, newest_request }} />
      <h1 className="text-2xl font-semibold tracking-tight">Needs me</h1>
      {REQUEST_KINDS.map((kind) => {
        const requests = open.filter((r) => r.kind === kind);
        if (!requests.length) return null;
        return (
          <section key={kind} className="mt-6" data-testid={`needs-me-${kind}`}>
            <h2 className="section-title">
              {KIND_LABEL[kind]} <span className="font-normal text-zinc-400">{requests.length}</span>
            </h2>
            <OpenRequests requests={requests} refs={refs} showAbout />
          </section>
        );
      })}
      {open_requests > open.length && <p className="mt-4 text-sm text-zinc-500">Showing the oldest {open.length}. The rest appear as you answer these.</p>}
      {!open.length && <p className="mt-10 text-center text-sm text-zinc-500">No agent is waiting for you.</p>}
      {answered.length > 0 && (
        <section className="mt-10" data-testid="needs-me-answered">
          <h2 className="section-title">Answered lately</h2>
          <AnsweredRequests requests={answered} refs={refs} />
        </section>
      )}
    </div>
  );
}

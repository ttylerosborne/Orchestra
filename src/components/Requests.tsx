import Link from "next/link";
import { ActorName } from "@/components/ActorName";
import { Markdown } from "@/components/Markdown";
import { RequestCard } from "@/components/RequestCard";
import { formatTimestamp } from "@/lib/dates";
import type { AnsweredRequest, OwnerRequest } from "@/lib/repo";
import type { RefMap } from "@/lib/refs";

export function OpenRequests({ requests, refs, showAbout = false }: { requests: OwnerRequest[]; refs: RefMap; showAbout?: boolean }) {
  return (
    <ul className="space-y-3">
      {requests.map((r) => (
        <RequestCard key={r.id} request={r} when={formatTimestamp(r.created_at)} showAbout={showAbout}>
          <Markdown refs={refs}>{r.question}</Markdown>
        </RequestCard>
      ))}
    </ul>
  );
}

export function AnsweredRequests({ requests, refs }: { requests: (OwnerRequest & Partial<AnsweredRequest>)[]; refs: RefMap }) {
  return (
    <ul className="space-y-3">
      {requests.map((r) => (
        <li key={r.id} className="card text-sm" data-testid="answered-request">
          <div className="text-xs text-zinc-500">
            <ActorName actor={r.asked_by} /> asked
          </div>
          <div className="break-words">
            <Markdown refs={refs}>{r.question}</Markdown>
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words font-medium">{r.answer}</p>
          <p className="mt-1 text-xs text-zinc-500">
            {formatTimestamp(r.answered_at!)} ·{" "}
            <Link href={`/feed?message=${r.answer_message_id}`} prefetch={false} className="underline">
              See it in the feed
            </Link>
          </p>
          {r.not_told && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
              @{r.asked_by.handle} was not told: {r.not_told}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** On a task or doc: what agents asked about it. */
export function Requests({ requests, refs }: { requests: OwnerRequest[]; refs: RefMap }) {
  const open = requests.filter((r) => r.status === "open");
  const answered = requests.filter((r) => r.status === "answered");
  if (!open.length && !answered.length) return null;
  return (
    <section className="mt-6 space-y-3" data-testid="requests">
      <h2 className="section-title">Questions</h2>
      {open.length > 0 && <OpenRequests requests={open} refs={refs} />}
      {answered.length > 0 && <AnsweredRequests requests={answered} refs={refs} />}
    </section>
  );
}

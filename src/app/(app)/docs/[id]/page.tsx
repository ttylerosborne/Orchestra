import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteDocAction, updateDocAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { ActorName } from "@/components/ActorName";
import { AutoSubmitSelect, AutoSubmitText } from "@/components/AutoSubmit";
import { Backlinks } from "@/components/Backlinks";
import { DocEditor } from "@/components/DocEditor";
import { Files } from "@/components/Files";
import { Requests } from "@/components/Requests";
import { requireOwner } from "@/lib/auth";
import { formatTimestamp } from "@/lib/dates";
import { GUIDE_SUMMARY_MAX } from "@/lib/guide";
import { getDoc, getGuide, listBacklinks, listDocHistory, listFiles, listLists, listRequestsAbout, NotFoundError, resolveRefs, type DocHistoryEntry } from "@/lib/repo";
import { describeRequest } from "@/lib/request-text";

function describe(h: DocHistoryEntry): string {
  if (h.entity_type === "request") return describeRequest(h);
  if (h.entity_type === "attachment") return h.action === "created" ? "attached a file" : h.action === "deleted" ? "removed a file" : "updated a file";
  if (h.action === "created") return "created this doc";
  if (h.action === "deleted") return "deleted this doc";
  const parts: string[] = [];
  if ("deleted_at" in h.changes) parts.push("restored this doc");
  if ("title" in h.changes) parts.push(`renamed it to "${h.changes.title.to}"`);
  if ("list_id" in h.changes) parts.push(h.changes.list_id.to ? "moved it to another list" : "took it off its list");
  if (h.edited_body) parts.push("edited the text");
  return parts.join(", ") || "updated it";
}

export default async function DocPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const { id } = await params;
  const doc = await getDoc(id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const [lists, history, files, backlinks, requests, guide] = await Promise.all([
    listLists(),
    listDocHistory(doc.id),
    listFiles({ type: "doc", id: doc.id }),
    listBacklinks("doc", doc.id),
    listRequestsAbout("doc", doc.id),
    getGuide(),
  ]);
  const isGuide = guide?.id === doc.id;
  const refs = await resolveRefs([doc.body_md, ...requests.map((r) => r.question)]);

  return (
    <article>
      <nav className="crumbs text-sm text-zinc-500">
        <Link href="/docs" className="hover:underline">
          Docs
        </Link>
      </nav>

      <ActionForm action={updateDocAction} className="mt-1">
        <input type="hidden" name="id" value={doc.id} />
        <AutoSubmitText
          key={doc.title}
          name="title"
          aria-label="Doc title"
          defaultValue={doc.title}
          maxLength={500}
          className="w-full rounded-md bg-transparent text-2xl font-semibold tracking-tight outline-none focus:bg-zinc-50 dark:focus:bg-zinc-900"
        />
      </ActionForm>
      <p className="mt-1 text-sm text-zinc-500" data-testid="doc-changed">
        Last changed by <ActorName actor={doc.updated_by_actor} /> · {formatTimestamp(doc.updated_at)}
      </p>

      {isGuide && (
        <p className="mt-3 text-sm text-zinc-500" data-testid="guide-note">
          Every agent gets the text above the first heading when it connects, up to {GUIDE_SUMMARY_MAX} characters, and is told to read the rest. Only you can change this doc.
        </p>
      )}

      <Requests requests={requests} refs={refs} />

      <div className="mt-4">
        <DocEditor key={doc.id} docId={doc.id} body={doc.body_md} bodyHash={doc.body_hash} refs={refs} />
      </div>

      <Files owner={{ type: "doc", id: doc.id }} files={files} />

      <Backlinks items={backlinks} />

      <ActionForm action={updateDocAction} className="mt-8 max-w-xs">
        <input type="hidden" name="id" value={doc.id} />
        <label className="section-title block" htmlFor="list_id">List</label>
        <AutoSubmitSelect id="list_id" name="list_id" defaultValue={doc.list_id ?? ""} key={doc.list_id ?? ""} className="input w-full py-1.5">
          <option value="">None</option>
          {doc.list_id && !lists.some((l) => l.id === doc.list_id) && <option value={doc.list_id}>{doc.list_name} (archived)</option>}
          {lists.map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </AutoSubmitSelect>
      </ActionForm>

      <section className="mt-8" data-testid="history">
        <h2 className="section-title">History</h2>
        <ol className="space-y-1.5 text-sm text-zinc-600 dark:text-zinc-400">
          {history.map((h) => (
            <li key={h.id} data-testid="history-item">
              <ActorName actor={h.actor} /> {describe(h)}
              {h.via !== "web" && <span className="text-zinc-400"> {h.device ? `on ${h.device}` : `via ${h.via.toUpperCase()}`}</span>}
              <span className="text-zinc-400"> · {formatTimestamp(h.created_at)}</span>
              {h.edited_body && (
                <>
                  {" · "}
                  <Link href={`/docs/${doc.id}/history/${h.id}`} className="text-indigo-600 underline dark:text-indigo-400">
                    See the version before
                  </Link>
                </>
              )}
            </li>
          ))}
        </ol>
      </section>

      {!isGuide && (
        <ActionForm action={deleteDocAction} className="mt-12">
          <input type="hidden" name="id" value={doc.id} />
          <button className="btn-danger">Delete doc</button>
        </ActionForm>
      )}
    </article>
  );
}

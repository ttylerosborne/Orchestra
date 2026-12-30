import Link from "next/link";
import { notFound } from "next/navigation";
import { restoreDocVersionAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { ActorName } from "@/components/ActorName";
import { Markdown } from "@/components/Markdown";
import { requireOwner } from "@/lib/auth";
import { formatTimestamp } from "@/lib/dates";
import { getDoc, getDocVersion, NotFoundError, resolveRefs } from "@/lib/repo";

export const metadata = { title: "Earlier version" };

export default async function DocVersionPage({ params }: { params: Promise<{ id: string; entry: string }> }) {
  await requireOwner();
  const { id, entry } = await params;
  if (!/^\d{1,15}$/.test(entry)) notFound();
  const load = async () => {
    const doc = await getDoc(id);
    return { doc, version: await getDocVersion(doc.id, Number(entry)) };
  };
  const { doc, version } = await load().catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const refs = await resolveRefs([version.body_md]);

  return (
    <article>
      <nav className="crumbs text-sm text-zinc-500">
        <Link href="/docs" className="hover:underline">
          Docs
        </Link>
        {" / "}
        <Link href={`/docs/${doc.id}`} className="hover:underline">
          {doc.title}
        </Link>
      </nav>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Earlier version</h1>
      <p className="mt-1 text-sm text-zinc-500">
        The text before <ActorName actor={version.replaced_by} /> edited it · {formatTimestamp(version.replaced_at)}
      </p>
      <ActionForm action={restoreDocVersionAction} className="mt-4">
        <input type="hidden" name="id" value={doc.id} />
        <input type="hidden" name="entry_id" value={version.entry_id} />
        <button className="btn-primary">Restore this version</button>
      </ActionForm>
      <div className="mt-4" data-testid="doc-version">
        {version.body_md.trim() ? <Markdown refs={refs}>{version.body_md}</Markdown> : <p className="text-sm text-zinc-500">The doc was empty.</p>}
      </div>
    </article>
  );
}

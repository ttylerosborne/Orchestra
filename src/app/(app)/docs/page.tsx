import { createDocAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { DocRow } from "@/components/DocRow";
import { GuideRow } from "@/components/GuideRow";
import { requireOwner } from "@/lib/auth";
import { getGuide, listDocs } from "@/lib/repo";

export const metadata = { title: "Docs" };

export default async function DocsPage() {
  await requireOwner();
  const guide = await getGuide();
  const docs = (await listDocs()).filter((d) => d.id !== guide?.id);
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Docs</h1>
      <ActionForm action={createDocAction} className="mt-4 flex gap-2">
        <input name="title" required maxLength={500} placeholder="New doc title" aria-label="New doc title" autoComplete="off" className="input min-w-0 flex-1" />
        <button className="btn-primary">Create doc</button>
      </ActionForm>
      {guide && <GuideRow guide={guide} />}
      <ul className="mt-4">
        {docs.map((d) => (
          <DocRow key={d.id} doc={d} showList />
        ))}
      </ul>
      {!docs.length && <p className="mt-10 text-center text-sm text-zinc-500">No docs yet.</p>}
    </div>
  );
}

import Link from "next/link";

export const metadata = { title: "Not found" };

/** For a task, list or doc that is gone. The navigation stays around it, because the home-screen app has no back button. */
export default function NotFound() {
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Not found</h1>
      <p className="mt-2 text-sm text-zinc-500">There is nothing here, or it was deleted. Deleted tasks wait in the Trash.</p>
      <Link href="/" className="mt-4 inline-block py-3 text-sm underline">
        Go to Today
      </Link>
    </div>
  );
}

import Link from "next/link";

export const metadata = { title: "Not found" };

/** For an address that no page has. */
export default function NotFound() {
  return (
    <main className="p-6 pt-[calc(1.5rem+var(--safe-top))]">
      <h1 className="text-2xl font-semibold tracking-tight">Not found</h1>
      <p className="mt-2 text-sm text-zinc-500">No page has this address.</p>
      <Link href="/" className="mt-4 inline-block py-3 text-sm underline">
        Go to Today
      </Link>
    </main>
  );
}

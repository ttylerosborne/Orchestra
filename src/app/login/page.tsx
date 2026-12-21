import { LoginForm } from "./LoginForm";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-xs">
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">Orchestra</h1>
        <p className="mb-6 text-sm text-zinc-500">Sign in to continue.</p>
        <LoginForm next={next} />
      </div>
    </main>
  );
}

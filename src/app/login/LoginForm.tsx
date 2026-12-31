"use client";

import { useActionState } from "react";
import { login } from "@/app/actions";
import { withConnectionError } from "@/lib/connection";

const signIn = withConnectionError(login);

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(signIn, undefined);
  return (
    <form action={action} className="space-y-3">
      {next && <input type="hidden" name="next" value={next} />}
      {/* Username field lets iCloud Keychain / password managers save the login. */}
      <input type="text" name="username" autoComplete="username" defaultValue="tyler" className="hidden" readOnly aria-hidden tabIndex={-1} />
      <input
        type="password"
        name="password"
        autoComplete="current-password"
        required
        autoFocus
        aria-label="Password"
        placeholder="Password"
        className="input w-full"
      />
      {state?.error && <p className="text-sm text-red-600" role="alert">{state.error}</p>}
      <button className="btn-primary w-full py-2.5" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

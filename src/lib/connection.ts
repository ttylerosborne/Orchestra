/**
 * Whether a server action failed because Orchestra couldn't be reached. Next.js gives its own errors
 * (a redirect, or something that went wrong on the server) a digest, and those are not ours to handle.
 */
export function isConnectionError(e: unknown): boolean {
  return e instanceof Error && !("digest" in e);
}

/** "May", because the save can arrive even when the answer to it gets lost. */
export const NOT_SAVED = "Orchestra couldn't be reached, so that may not have saved. Check your connection and try again.";
export const OFFLINE_NOT_SAVED = "You're offline, so that wasn't saved. Try again when you're back online.";

/** What to say about a save that failed. Rethrows what isn't about the connection. */
export function whySaveFailed(e: unknown): string {
  if (!isConnectionError(e)) throw e;
  return navigator.onLine ? NOT_SAVED : OFFLINE_NOT_SAVED;
}

/** For useActionState: a save that can't reach Orchestra shows up as the form's error instead of taking the page down. */
export function withConnectionError<S extends { error?: string } | undefined, R extends { error?: string }>(action: (prev: S, fd: FormData) => Promise<R>) {
  return async (prev: S, fd: FormData): Promise<R> => {
    try {
      return await action(prev, fd);
    } catch (e) {
      return { error: whySaveFailed(e) } as R;
    }
  };
}

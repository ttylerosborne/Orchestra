/** Next.js gives a redirect, and anything that went wrong inside a server action, a digest. Those are not ours to handle. */
const isNextError = (e: unknown) => !(e instanceof Error) || "digest" in e;

/** "May", because the save can arrive even when the answer to it gets lost. */
export const NOT_SAVED = "Orchestra couldn't be reached, so that may not have saved. Check your connection and try again.";
export const OFFLINE_NOT_SAVED = "You're offline, so that wasn't saved. Try again when you're back online.";
/** The server answered, but not in a way this page understands. Mostly: Orchestra was updated while the app stayed open. */
export const RELOAD_NEEDED = "That didn't save, because this page is out of date. Copy anything you typed, then reload.";

/** What to say about a save that failed. Rethrows what isn't about getting through to Orchestra. */
export function whySaveFailed(e: unknown): string {
  if (isNextError(e)) throw e;
  if (!navigator.onLine) return OFFLINE_NOT_SAVED;
  // A fetch that gets no answer fails with a TypeError in every browser.
  return e instanceof TypeError ? NOT_SAVED : RELOAD_NEEDED;
}

export const FAILED = "That didn't work. Try again.";
/** Something that went wrong and that Tyler can read as it is. */
export class Problem extends Error {}

/** Says why a save failed. What went wrong on the server itself only gets "try again". */
export function whyFailed(e: unknown): string {
  try {
    return whySaveFailed(e);
  } catch {
    return FAILED;
  }
}

/** For what the server is asked to do. Errors from the browser itself mean something else. */
export const askServer = <T>(answer: Promise<T>): Promise<T> =>
  answer.catch((e): never => {
    throw new Problem(whyFailed(e));
  });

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

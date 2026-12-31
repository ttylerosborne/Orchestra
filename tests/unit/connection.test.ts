import { afterEach, expect, test, vi } from "vitest";
import { NOT_SAVED, OFFLINE_NOT_SAVED, RELOAD_NEEDED, whySaveFailed, withConnectionError } from "@/lib/connection";

afterEach(() => vi.unstubAllGlobals());

const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/docs;307;" });

test("no answer, an answer this page can't read, and an error on the server are told apart", () => {
  vi.stubGlobal("navigator", { onLine: true });
  expect(whySaveFailed(new TypeError("Load failed"))).toBe(NOT_SAVED);
  // What Next.js throws when the page is older than the server.
  expect(whySaveFailed(new Error('Server Action "abc" was not found on the server.'))).toBe(RELOAD_NEEDED);
  const onServer = Object.assign(new Error("x"), { digest: "123" });
  expect(() => whySaveFailed(redirect)).toThrow(redirect);
  expect(() => whySaveFailed(onServer)).toThrow(onServer);
});

test("a form shows a lost connection as its error, and lets everything else through", async () => {
  const fail = (e: Error) => withConnectionError(async (): Promise<{ error?: string }> => { throw e; })(undefined, new FormData());
  vi.stubGlobal("navigator", { onLine: true });
  expect(await fail(new TypeError("Failed to fetch"))).toEqual({ error: NOT_SAVED });
  vi.stubGlobal("navigator", { onLine: false });
  expect(await fail(new TypeError("Failed to fetch"))).toEqual({ error: OFFLINE_NOT_SAVED });
  await expect(fail(redirect)).rejects.toBe(redirect);
  expect(await withConnectionError(async () => ({ error: "Pick a list" }))(undefined, new FormData())).toEqual({ error: "Pick a list" });
});

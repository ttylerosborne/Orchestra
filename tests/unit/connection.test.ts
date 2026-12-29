import { afterEach, expect, test, vi } from "vitest";
import { isConnectionError, NOT_SAVED, OFFLINE_NOT_SAVED, withConnectionError } from "@/lib/connection";

afterEach(() => vi.unstubAllGlobals());

const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/docs;307;" });

test("a failed fetch is a connection error, a redirect or a server error is not", () => {
  expect(isConnectionError(new TypeError("Load failed"))).toBe(true);
  expect(isConnectionError(redirect)).toBe(false);
  expect(isConnectionError(Object.assign(new Error("x"), { digest: "123" }))).toBe(false);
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

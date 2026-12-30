import { afterEach, expect, test, vi } from "vitest";

const write = vi.hoisted(() => ({ finish: () => {} }));
vi.mock("@/lib/log-web-error", () => ({ logWebError: () => new Promise<void>((resolve) => (write.finish = resolve)) }));

// Where Vercel puts what belongs to the current request, and where @vercel/functions looks for it.
const CONTEXT = Symbol.for("@vercel/request-context");
afterEach(() => Reflect.deleteProperty(globalThis, CONTEXT));

test("Vercel is asked to stay up until a broken page is in the error log", async () => {
  const held: Promise<unknown>[] = [];
  Reflect.set(globalThis, CONTEXT, { get: () => ({ waitUntil: (p: Promise<unknown>) => held.push(p) }) });
  const { onRequestError } = await import("@/instrumentation");
  const request = { path: "/", method: "GET", headers: {} };
  void onRequestError(new Error("broken"), request, { routerKind: "App Router", routePath: "/", routeType: "render", revalidateReason: undefined } as never);
  expect(held).toHaveLength(1);

  let done = false;
  void held[0].then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(done, "it waits for the write").toBe(false);
  write.finish();
  await held[0];
});

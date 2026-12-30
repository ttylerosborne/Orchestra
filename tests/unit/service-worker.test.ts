import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

// Playwright can deliver a push but not tap a notification, so the tap is tested here, on the real file.
const ORIGIN = "https://orchestra.example";

async function tap(data: unknown) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const openWindow = vi.fn(async () => {});
  const worker = {
    location: { origin: ORIGIN },
    clients: { openWindow },
    addEventListener: (name: string, run: (event: unknown) => void) => (listeners[name] = run),
  };
  new Function("self", readFileSync("public/sw.js", "utf8"))(worker);
  const close = vi.fn();
  let work: Promise<void> | undefined;
  listeners.notificationclick({ notification: { data, close }, waitUntil: (p: Promise<void>) => (work = p) });
  await work;
  expect(close).toHaveBeenCalled();
  return openWindow.mock.calls.flat();
}

it("a tap opens what the notification is about", async () => {
  expect(await tap({ path: "/feed?message=1" })).toEqual([`${ORIGIN}/feed?message=1`]);
});

it("a tap never leaves Orchestra", async () => {
  for (const path of ["https://evil.example/", "//evil.example"]) expect(await tap({ path })).toEqual([`${ORIGIN}/`]);
  expect(await tap(null)).toEqual([`${ORIGIN}/`]);
});

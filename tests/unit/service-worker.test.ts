import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

// Playwright can deliver a push but not tap a notification, so the tap is tested here, on the real file.
const ORIGIN = "https://orchestra.example";

async function tap(data: unknown, openAt: string[]) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const windows = openAt.map((path) => ({ url: ORIGIN + path, focus: vi.fn(async () => {}) }));
  const openWindow = vi.fn(async () => {});
  const worker = {
    location: { origin: ORIGIN },
    clients: { matchAll: async () => windows, openWindow },
    addEventListener: (name: string, run: (event: unknown) => void) => (listeners[name] = run),
  };
  new Function("self", readFileSync("public/sw.js", "utf8"))(worker);
  const close = vi.fn();
  let work: Promise<void> | undefined;
  listeners.notificationclick({ notification: { data, close }, waitUntil: (p: Promise<void>) => (work = p) });
  await work;
  expect(close).toHaveBeenCalled();
  return { opened: openWindow.mock.calls.flat(), focused: windows.filter((w) => w.focus.mock.calls.length).map((w) => w.url) };
}

it("a tap opens what the notification is about, and leaves a window with something else alone", async () => {
  expect(await tap({ path: "/tasks/1" }, ["/docs/2"])).toEqual({ opened: [`${ORIGIN}/tasks/1`], focused: [] });
});

it("a tap goes to the window that already shows it", async () => {
  expect(await tap({ path: "/tasks/1" }, ["/docs/2", "/tasks/1"])).toEqual({ opened: [], focused: [`${ORIGIN}/tasks/1`] });
});

it("a tap never leaves Orchestra", async () => {
  for (const path of ["https://evil.example/", "//evil.example"]) expect(await tap({ path }, [])).toEqual({ opened: [`${ORIGIN}/`], focused: [] });
  expect(await tap(null, [])).toEqual({ opened: [`${ORIGIN}/`], focused: [] });
});

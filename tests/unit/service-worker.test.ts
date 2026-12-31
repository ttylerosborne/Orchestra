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

async function changeAddress(event: object, fetched = vi.fn(async () => {})) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const subscribe = vi.fn(async () => subscription("https://push.example/made"));
  const worker = {
    registration: { pushManager: { subscribe } },
    fetch: fetched,
    addEventListener: (name: string, run: (event: unknown) => void) => (listeners[name] = run),
  };
  new Function("self", readFileSync("public/sw.js", "utf8"))(worker);
  let work: Promise<void> | undefined;
  listeners.pushsubscriptionchange({ ...event, waitUntil: (p: Promise<void>) => (work = p) });
  await work;
  return { subscribe, sent: fetched.mock.calls.map((call: unknown[]) => [call[0], JSON.parse((call[1] as RequestInit).body as string)]) };
}
const keys = { p256dh: "p", auth: "a" };
const options = { userVisibleOnly: true, applicationServerKey: new ArrayBuffer(1) };
const subscription = (endpoint: string) => ({ endpoint, options, toJSON: () => ({ endpoint, keys }) });
const old = subscription("https://push.example/old");

it("tells the server when the browser changed the address", async () => {
  const { subscribe, sent } = await changeAddress({ oldSubscription: old, newSubscription: subscription("https://push.example/new") });
  expect(subscribe).not.toHaveBeenCalled();
  expect(sent).toEqual([["/push/renew", { was: old.endpoint, address: "https://push.example/new", keys }]]);
});

it("subscribes again when the browser only took the old address away", async () => {
  const { subscribe, sent } = await changeAddress({ oldSubscription: old, newSubscription: null });
  expect(subscribe).toHaveBeenCalledWith(options);
  expect(sent).toEqual([["/push/renew", { was: old.endpoint, address: "https://push.example/made", keys }]]);
});

it("leaves it to the app when it doesn't know the old address, or can't reach the server", async () => {
  expect((await changeAddress({})).sent).toEqual([]);
  await changeAddress({ oldSubscription: old }, vi.fn(async () => Promise.reject(new TypeError("offline"))));
});

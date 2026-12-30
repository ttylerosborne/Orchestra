// The browser's side of notifications: this device's own address, and keeping it alive.
import { addPushDeviceAction, removePushDeviceAction } from "@/app/actions";
import type { PushState } from "@/lib/repo";

/**
 * This browser's device on the server. Its address can change and its subscription can vanish without a word, so this
 * is what still says that notifications were on here.
 */
const KEPT = "push-device";
/** Tells the parts of the page that show this device's state to look again. */
export const PUSH_CHANGED = "push-changed";
const LOCK = "push";
const TIMEOUT_MS = 10_000;

export const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** One at a time, also across tabs, so two can't each get an address and leave one dead. */
const alone = <T>(work: () => Promise<T>): Promise<T> => navigator.locks.request(LOCK, work) as Promise<T>;

const changed = () => window.dispatchEvent(new Event(PUSH_CHANGED));

const currentSubscription = async () => (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) ?? null;

export const registerWorker = () => navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });

async function subscribe(publicKey: string): Promise<PushSubscription> {
  await registerWorker();
  const worker = await navigator.serviceWorker.ready;
  // Start clean: an address left from before may be dead, or tied to another key.
  await (await worker.pushManager.getSubscription())?.unsubscribe();
  return worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
}

/** Needs permission first. Returns what went wrong, if anything. */
export function turnOnHere(publicKey: string, label: string): Promise<{ error?: string }> {
  return alone(async () => {
    const before = localStorage.getItem(KEPT);
    const { endpoint, keys } = (await subscribe(publicKey)).toJSON();
    const { id, error } = await addPushDeviceAction({ address: endpoint, keys, label });
    if (!id) return { error };
    localStorage.setItem(KEPT, id);
    if (before && before !== id) await removePushDeviceAction({ id: before });
    changed();
    return {};
  });
}

/** Stops this browser from getting anything. Safe when it never did. */
export async function turnOffHere() {
  if (!canPush()) return;
  // Takes the lock away from whoever has it, so signing out never waits for a check that is stuck. If that check
  // still finishes, the server tells it that this device is off.
  await navigator.locks.request(LOCK, { steal: true }, async () => {
    const id = localStorage.getItem(KEPT);
    localStorage.removeItem(KEPT);
    const subscription = await currentSubscription();
    try {
      if (id) await removePushDeviceAction({ id });
      if (subscription) await removePushDeviceAction({ address: subscription.endpoint });
    } finally {
      await subscription?.unsubscribe(); // also without the server, which then finds the address dead
      changed();
    }
  });
}

async function ask<T>(path: string, body: object): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok || res.redirected) throw new Error("could not ask"); // redirected: signed out
  return res.json();
}

/**
 * Turns this device on again if its address died, or if the browser dropped it.
 * on: it works. off: it was never on, or Tyler turned it off or blocked it. ask: it stopped, and needs a tap from him.
 * Throws when the server can't be reached.
 */
export async function keepOn(): Promise<"on" | "off" | "ask"> {
  if (!canPush()) return "off";
  return alone(async () => {
    const subscription = await currentSubscription();
    const id = localStorage.getItem(KEPT);
    if (!id && !subscription) return "off";
    const { device, publicKey } = await ask<PushState>("/push/state", { id, address: subscription?.endpoint ?? null });
    if (!device || device.state === "off") {
      localStorage.removeItem(KEPT);
      return "off";
    }
    localStorage.setItem(KEPT, device.id);
    const isCurrent = subscription?.endpoint === device.address;
    if (isCurrent && device.state === "on") return "on";
    if (Notification.permission === "denied") return "off";
    if (Notification.permission !== "granted") return "ask";
    // An address the server doesn't know yet is new and good. The browser changed it and could not say so.
    const fresh = subscription && !isCurrent ? subscription : await subscribe(publicKey).catch(() => null);
    if (!fresh) return "ask";
    const { endpoint, keys } = fresh.toJSON();
    const { on } = await ask<{ on: boolean }>("/push/renew", { id: device.id, address: endpoint, keys });
    if (!on) {
      // He turned it off in the meantime.
      localStorage.removeItem(KEPT);
      await fresh.unsubscribe();
    }
    changed();
    return on ? "on" : "off";
  });
}

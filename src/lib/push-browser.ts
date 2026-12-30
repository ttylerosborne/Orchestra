// The browser's side of notifications: this device's own address, and keeping it alive.
import { addPushDeviceAction, removePushDeviceAction } from "@/app/actions";

/**
 * The address this browser was turned on with. Browsers can drop theirs without a word, and then this is the only
 * trace that notifications were ever on here.
 */
const KEPT = "push-address";
/** Tells the parts of the page that show this device's state to look again. */
export const PUSH_CHANGED = "push-changed";

export type PushState = "on" | "gone";

export const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** One at a time, also across tabs, so two can't each get an address and leave one dead. */
const alone = <T>(work: () => Promise<T>): Promise<T> => navigator.locks.request("push", work) as Promise<T>;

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
    const result = await addPushDeviceAction({ address: endpoint, keys, label });
    if (result.error) return result;
    localStorage.setItem(KEPT, endpoint!);
    if (before && before !== endpoint) await removePushDeviceAction({ address: before });
    changed();
    return {};
  });
}

/** Stops this browser from getting anything. Safe when it never did. */
export async function turnOffHere() {
  if (!canPush()) return;
  await alone(async () => {
    const subscription = await currentSubscription();
    const addresses = new Set([localStorage.getItem(KEPT), subscription?.endpoint]);
    localStorage.removeItem(KEPT);
    try {
      for (const address of addresses) if (address) await removePushDeviceAction({ address });
    } finally {
      await subscription?.unsubscribe(); // also without the server, which then finds the address dead
      changed();
    }
  });
}

async function ask<T>(path: string, body: object): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok || res.redirected) throw new Error("could not ask"); // redirected: signed out
  return res.json();
}

/**
 * Turns this device on again if its address died, or if the browser dropped it. False if that takes a tap from Tyler.
 * Leaves a device alone that was never on, or that he turned off here or on another one. Throws when offline.
 */
export async function keepOn(): Promise<boolean> {
  if (!canPush()) return true;
  return alone(async () => {
    const subscription = await currentSubscription();
    const known = [localStorage.getItem(KEPT), subscription?.endpoint].filter((a) => a != null);
    if (!known.length) return true;
    const { states, publicKey } = await ask<{ states: Record<string, PushState>; publicKey: string }>("/push/state", { addresses: known });
    if (subscription && states[subscription.endpoint] === "on") {
      localStorage.setItem(KEPT, subscription.endpoint);
      return true;
    }
    const was = known.find((a) => states[a]);
    if (!was) {
      localStorage.removeItem(KEPT);
      return true;
    }
    if (Notification.permission === "denied") return true; // he blocked it himself, and Settings says so
    if (Notification.permission !== "granted") return false;
    try {
      // One the server doesn't know yet is new and good. The browser changed it and could not say so.
      const fresh = subscription && !states[subscription.endpoint] ? subscription : await subscribe(publicKey);
      const { endpoint, keys } = fresh.toJSON();
      const { on } = await ask<{ on: boolean }>("/push/renew", { was, address: endpoint, keys });
      if (on) localStorage.setItem(KEPT, endpoint!);
      else localStorage.removeItem(KEPT);
      changed();
      return true;
    } catch {
      return false;
    }
  });
}

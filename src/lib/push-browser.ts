// The browser's side of notifications: this device's own address, and keeping it alive.
import { addPushDeviceAction, removePushDeviceAction } from "@/app/actions";
import { askServer } from "@/lib/connection";
import type { PushState } from "@/lib/repo";

/**
 * This browser's device on the server. Its address can change and its subscription can vanish without a word, so this
 * is what still says that notifications were on here.
 */
const KEPT = "push-device";
/** Tells the parts of the page that show this device's state to look again. */
export const PUSH_CHANGED = "push-changed";
/** Changes each time this browser is turned off, so work that was still running can tell. */
const TURNED_OFF = "push-turned-off";
const LOCK = "push";
const TIMEOUT_MS = 10_000;
const WAIT_TO_TURN_OFF_MS = 2_000;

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
  return new Promise((done, failed) => {
    setTimeout(() => failed(new Error("the browser took too long")), TIMEOUT_MS);
    worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }).then(done, failed);
  });
}

/** Needs permission first. Returns what went wrong, if anything. */
export function turnOnHere(publicKey: string, label: string): Promise<{ error?: string }> {
  return alone(async () => {
    const before = localStorage.getItem(KEPT);
    const turnedOff = localStorage.getItem(TURNED_OFF);
    const overtaken = () => localStorage.getItem(TURNED_OFF) !== turnedOff;
    const subscription = await subscribe(publicKey);
    const { endpoint, keys } = subscription.toJSON();
    const { id, error } = overtaken() ? {} : await askServer(addPushDeviceAction({ address: endpoint, keys, label }));
    if (overtaken()) {
      // Turning off comes last. Without its subscription the address is dead, also if the server can't be told.
      await subscription.unsubscribe();
      if (id) await removePushDeviceAction({ id });
      return { error: "Notifications were turned off in the meantime." };
    }
    if (!id) return { error };
    localStorage.setItem(KEPT, id);
    if (before && before !== id) await removePushDeviceAction({ id: before });
    changed();
    return {};
  });
}

/**
 * Runs alone, but doesn't hang on something that is stuck: after a moment it takes the lock away. What had it may still
 * finish: turning on then undoes itself, and the server refuses to renew a device that is off.
 */
async function overtaking(work: () => Promise<void>) {
  if (!canPush()) return;
  let started = false;
  const once = () => ((started = true), work());
  await navigator.locks.request(LOCK, { signal: AbortSignal.timeout(WAIT_TO_TURN_OFF_MS) }, once).catch((e) => {
    if (started) throw e;
    return navigator.locks.request(LOCK, { steal: true }, work);
  });
}

async function forget() {
  localStorage.setItem(TURNED_OFF, crypto.randomUUID());
  localStorage.removeItem(KEPT);
  await (await currentSubscription())?.unsubscribe();
  changed();
}

/** Stops this browser without telling the server, which then finds the address dead. For after signing out. */
export const forgetHere = () => overtaking(forget);

/**
 * Stops this browser from getting anything. Safe when it never did. The server first: if it can't be told, this throws
 * and the device stays on, so what the screen says is right and he can try again.
 */
export const turnOffHere = () =>
  overtaking(async () => {
    localStorage.setItem(TURNED_OFF, crypto.randomUUID()); // now, so turning on that is still running stops
    const id = localStorage.getItem(KEPT);
    const subscription = await currentSubscription();
    if (id) await askServer(removePushDeviceAction({ id }));
    if (subscription) await askServer(removePushDeviceAction({ address: subscription.endpoint }));
    await forget();
  });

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
    const turnedOff = localStorage.getItem(TURNED_OFF);
    const { device, publicKey } = await ask<PushState>("/push/state", { id, address: subscription?.endpoint ?? null });
    // Turned off or signed out while this was on its way. The answer is old, and keeping the id would turn it on again later.
    if (localStorage.getItem(TURNED_OFF) !== turnedOff) return "off";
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
    // He turned it off in the meantime. If he also turned it on again since, that one stays.
    if (!on && localStorage.getItem(KEPT) === device.id) {
      localStorage.removeItem(KEPT);
      await fresh.unsubscribe();
    }
    changed();
    return on ? "on" : "off";
  });
}

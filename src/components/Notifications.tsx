"use client";

import { useEffect, useState, useTransition } from "react";
import { addPushDeviceAction, logout, removePushDeviceAction, saveNotificationSettingsAction, sendTestNotificationAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { NOTIFY_EVENTS, type NotifyEvent } from "@/lib/choices";
import { OFFLINE_NOT_SAVED, whySaveFailed } from "@/lib/connection";
import type { NotificationSettings } from "@/lib/schemas";

const EVENTS: Record<NotifyEvent, string> = {
  request: "An agent asks me something",
  reply: "An agent replies to me",
  mention: "An agent mentions me",
  failed: "A message could not reach an agent",
};

const FAILED = "That didn't work. Try again.";

type Device = { id: string; label: string; address: string; status: string };
/** address is this browser's own, when it has one. The device is on if the server knows that address too. */
type Here = { state: "checking" | "unsupported" | "needs-home-screen" | "blocked" } | { state: "ready"; address: string | null };

const isIPad = () => /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
const isIPhone = () => /iPhone|iPod|iPad/.test(navigator.userAgent) || isIPad();

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || isIPad()) return "iPad";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const system = /Macintosh/.test(ua) ? "Mac" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : "this computer";
  return `${browser} on ${system}`;
}

const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function lookHere(): Promise<Here> {
  // Safari only offers push to an app opened from the Home Screen.
  if (!canPush()) return { state: isIPhone() && !window.matchMedia("(display-mode: standalone)").matches ? "needs-home-screen" : "unsupported" };
  if (Notification.permission === "denied") return { state: "blocked" };
  const worker = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  return { state: "ready", address: (await worker.pushManager.getSubscription())?.endpoint ?? null };
}

async function subscriptionHere() {
  if (!canPush()) return null;
  return (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) ?? null;
}

/** Says why a save failed. What went wrong on the server itself only gets "try again". */
function why(e: unknown): string {
  try {
    return whySaveFailed(e);
  } catch {
    return FAILED;
  }
}

/** For what the server is asked to do. Errors from the browser itself mean something else. */
const ask = <T,>(answer: Promise<T>) =>
  answer.catch((e): never => {
    throw new Problem(why(e));
  });

const isRedirect = (e: unknown) => e instanceof Error && "digest" in e && String(e.digest).startsWith("NEXT_REDIRECT");

export function Notifications({ saved, devices, publicKey }: { saved: NotificationSettings; devices: Device[]; publicKey: string }) {
  const [here, setHere] = useState<Here>({ state: "checking" });
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, start] = useTransition();
  const mine = here.state === "ready" ? devices.find((d) => d.address === here.address) : undefined;

  useEffect(() => {
    lookHere().then(setHere, () => setHere({ state: "unsupported" }));
  }, []);

  /** Runs one button's work and shows what it says. */
  const run = (work: () => Promise<string | null>) =>
    start(async () => {
      setNote(null);
      try {
        // Before anything changes, so this device and the server keep agreeing.
        if (!navigator.onLine) throw new Problem(OFFLINE_NOT_SAVED);
        const text = await work();
        setNote(text ? { text, bad: false } : null);
      } catch (e) {
        setNote({ text: e instanceof Problem ? e.message : FAILED, bad: true });
      }
    });

  const turnOn = () =>
    run(async () => {
      // First, because browsers only ask right after a tap.
      const permission = await Notification.requestPermission();
      if (permission === "denied") {
        setHere({ state: "blocked" });
        return null;
      }
      if (permission !== "granted") throw new Problem("Notifications stay off until you allow them.");
      const worker = await navigator.serviceWorker.ready;
      // Start clean: an address left from before may be dead, or tied to another key.
      await (await worker.pushManager.getSubscription())?.unsubscribe();
      const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
      const { endpoint, keys } = subscription.toJSON();
      const { error } = await ask(addPushDeviceAction({ address: endpoint, keys, label: deviceName() }));
      if (error) throw new Problem(error);
      setHere({ state: "ready", address: subscription.endpoint });
      return "On. Send a test to see one.";
    });

  const turnOff = () =>
    run(async () => {
      const subscription = await subscriptionHere();
      if (subscription) {
        // The server first. If it can't be told, this device stays on, so the screen is right and he can try again.
        await ask(removePushDeviceAction({ address: subscription.endpoint }));
        await subscription.unsubscribe();
      }
      setHere({ state: "ready", address: null });
      return "Off on this device.";
    });

  const sendTest = (id: string) =>
    run(async () => {
      const { error } = await ask(sendTestNotificationAction(id));
      if (error) throw new Problem(`It didn't go out: ${error}`);
      return "Sent. It should show up in a few seconds.";
    });

  return (
    <div data-testid="notifications">
      <p className="mb-3 text-sm text-zinc-500">Orchestra can tell you when an agent needs you, without the app being open. Turn it on once on each device.</p>
      <div className="flex min-h-11 flex-wrap items-center gap-2 text-sm">
        {here.state === "checking" && <p className="text-zinc-500">Checking this device…</p>}
        {here.state === "unsupported" && <p>This browser can&apos;t show notifications.</p>}
        {here.state === "needs-home-screen" && (
          <p>On the iPhone, notifications need Orchestra on the Home Screen. In Safari tap Share, then Add to Home Screen. Open Orchestra from there and come back to this page.</p>
        )}
        {here.state === "blocked" && <p>Notifications from Orchestra are blocked on this device. Allow them in its notification settings, then open this page again.</p>}
        {here.state === "ready" && !mine && (
          <button type="button" className="btn-primary min-h-11" disabled={busy} onClick={turnOn}>
            {busy ? "Turning on…" : "Turn on for this device"}
          </button>
        )}
        {mine && (
          <>
            <button type="button" className="btn-ghost min-h-11" disabled={busy} onClick={() => sendTest(mine.id)}>
              Send a test notification
            </button>
            <button type="button" className="btn-danger min-h-11" disabled={busy} onClick={turnOff}>
              Turn off for this device
            </button>
          </>
        )}
      </div>
      {note && (
        <p role="status" className={`text-sm ${note.bad ? "text-red-600" : "text-zinc-500"}`}>
          {note.text}
        </p>
      )}
      {devices.length > 0 && (
        <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
          {devices.map((d) => (
            <li key={d.id} data-testid="push-device" className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <span className="font-medium">{d.label}</span> {d === mine && <span className="text-sm text-zinc-500">(this device)</span>}
                <div className="text-xs text-zinc-500">{d.status}</div>
              </div>
              {d !== mine && (
                <button
                  type="button"
                  className="btn-danger min-h-11"
                  aria-label={`Turn off ${d.label}`}
                  disabled={busy}
                  onClick={() => run(async () => (await ask(removePushDeviceAction({ id: d.id })), `Off on ${d.label}.`))}
                >
                  Turn off
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Choices saved={saved} />
    </div>
  );
}

/** A reason Tyler can read, unlike an error thrown by the browser. */
class Problem extends Error {}

function Choices({ saved }: { saved: NotificationSettings }) {
  const [events, setEvents] = useState(saved.events);
  const [quiet, setQuiet] = useState(saved.quiet);
  const [result, setResult] = useState<{ error?: string } | null>(null);
  const [busy, start] = useTransition();
  const save = () =>
    start(async () => {
      setResult(await saveNotificationSettingsAction({ events, quiet }).catch((e) => ({ error: why(e) })));
    });
  const time = (end: "from" | "to", label: string) => (
    <label className="flex flex-col gap-1 text-xs text-zinc-500">
      {label}
      <input type="time" required value={quiet[end]} onChange={(e) => setQuiet({ ...quiet, [end]: e.target.value })} className="input" />
    </label>
  );
  return (
    <form
      className="mt-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <fieldset>
        <legend className="text-sm font-medium">Tell me when</legend>
        {NOTIFY_EVENTS.map((event) => (
          <label key={event} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5"
              checked={events.includes(event)}
              onChange={(e) => setEvents(e.target.checked ? [...events, event] : events.filter((x) => x !== event))}
            />
            {EVENTS[event]}
          </label>
        ))}
      </fieldset>
      <label className="mt-2 flex min-h-11 items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-5" checked={quiet.on} onChange={(e) => setQuiet({ ...quiet, on: e.target.checked })} />
        Quiet hours
      </label>
      {quiet.on && (
        <div className="flex flex-wrap items-end gap-3">
          {time("from", "From")}
          {time("to", "To")}
        </div>
      )}
      <p className="mt-1 text-sm text-zinc-500">These are the same on all your devices. What comes in during quiet hours waits, and arrives as one notification when they end.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="btn-ghost min-h-11" disabled={busy}>
          Save notification settings
        </button>
        {result && (
          <p role="status" className={`text-sm ${result.error ? "text-red-600" : "text-zinc-500"}`}>
            {result.error ?? "Saved"}
          </p>
        )}
      </div>
    </form>
  );
}

/** Also turns notifications off here, because they show what agents write to whoever holds the device. */
export function SignOut() {
  return (
    <ActionForm
      action={async () => {
        const subscription = await subscriptionHere().catch(() => null);
        const told = subscription && (await removePushDeviceAction({ address: subscription.endpoint }).then(() => true, () => false));
        if (told) await subscription.unsubscribe().catch(() => {});
        try {
          await logout();
        } catch (e) {
          // Signed out, which arrives as a redirect: stop them here too, and the server finds the address dead.
          // If signing out failed as well, nothing has changed and they stay on.
          if (!told && isRedirect(e)) await subscription?.unsubscribe().catch(() => {});
          throw e;
        }
      }}
    >
      <button className="btn-ghost">Sign out</button>
    </ActionForm>
  );
}

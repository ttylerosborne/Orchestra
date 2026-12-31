// Shows notifications and opens what they are about. It caches nothing and never touches a page's requests.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function read(data) {
  try {
    return data.json();
  } catch {
    return {};
  }
}

self.addEventListener("push", (event) => {
  // Safari takes the permission away if a push shows nothing, so there is always something to show.
  const { title = "Orchestra", body = "Something new is waiting for you.", path = "/", tag = "orchestra", badge } = read(event.data);
  const work = [
    self.registration.showNotification(title, { body, tag, renotify: true, icon: "/icons/icon-192.png", data: { path } }),
  ];
  if (typeof badge === "number" && self.navigator.setAppBadge) work.push(self.navigator.setAppBadge(badge).catch(() => {}));
  event.waitUntil(Promise.all(work));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let url = new URL(event.notification.data?.path ?? "/", self.location.origin);
  if (url.origin !== self.location.origin) url = new URL("/", self.location.origin);
  // Always a new window. A window only reports the address it was first loaded with, so there is no telling
  // what an open one shows by now, and moving it could lose unsaved typing.
  event.waitUntil(self.clients.openWindow(url.href));
});

// Some browsers say so when they change a device's address. Where they don't, or where this fails, the app
// notices the next time it opens (src/lib/push-browser.ts).
async function renew({ oldSubscription, newSubscription }) {
  if (!oldSubscription) return;
  const subscription = newSubscription ?? (await self.registration.pushManager.subscribe(oldSubscription.options));
  const { endpoint, keys } = subscription.toJSON();
  await self.fetch("/push/renew", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ was: oldSubscription.endpoint, address: endpoint, keys }),
  });
}

self.addEventListener("pushsubscriptionchange", (event) => event.waitUntil(renew(event).catch(() => {})));

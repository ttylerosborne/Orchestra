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
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => w.url === url.href);
      // Never moves a window that shows something else, because there may be unsaved typing in it.
      if (open) await open.focus();
      else await self.clients.openWindow(url.href);
    })(),
  );
});

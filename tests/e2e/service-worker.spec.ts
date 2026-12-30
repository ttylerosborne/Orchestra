import { expect, test } from "@playwright/test";

// Only Chromium lets a test deliver a push, and only the full browser: the small one that Playwright
// uses for headless runs refuses every notification, even when the test allows them.
test.use({ channel: "chromium" });

test("the service worker shows what was pushed, and always shows something", async ({ page, context }) => {
  await context.grantPermissions(["notifications"]);
  const cdp = await context.newCDPSession(page);
  const registered = new Promise<string>((done) => {
    cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => registrations[0] && done(registrations[0].registrationId));
  });
  await cdp.send("ServiceWorker.enable");
  await page.goto("/settings");
  const registrationId = await registered;
  await page.evaluate(() => navigator.serviceWorker.ready);
  const push = (data: string) => cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(page.url()).origin, registrationId, data });
  const shown = () =>
    page.evaluate(async () => {
      const worker = await navigator.serviceWorker.ready;
      return (await worker.getNotifications()).map((n) => ({ title: n.title, body: n.body, path: n.data.path })).sort((a, b) => a.title.localeCompare(b.title));
    });
  await push(JSON.stringify({ title: "Gate Bot asks", body: "Red?", path: "/needs-me", tag: "a" }));
  await push(JSON.stringify({ title: "Gate Bot asks", body: "Blue?", path: "/needs-me", tag: "a" }));
  await push("not json");
  await expect.poll(shown).toEqual([
    { title: "Gate Bot asks", body: "Blue?", path: "/needs-me" },
    { title: "Orchestra", body: "Something new is waiting for you.", path: "/" },
  ]);
});

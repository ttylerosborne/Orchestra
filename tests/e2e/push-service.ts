import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify, type ECDH } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";

let open: Server[] = [];

type Message = { title: string; body: string; path: string; tag: string; badge?: number };
export type Pushed = { headers: IncomingHttpHeaders; message: Message };

/** Undoes the encryption of web push (RFC 8291) the way a browser does. Throws if anything about it is wrong. */
function decrypt(body: Buffer, browser: ECDH, auth: Buffer): Message {
  const salt = body.subarray(0, 16);
  const keyLength = body[20];
  const sender = body.subarray(21, 21 + keyLength);
  const sealed = body.subarray(21 + keyLength);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), browser.getPublicKey(), sender]);
  const secret = Buffer.from(hkdfSync("sha256", browser.computeSecret(sender), auth, info, 32));
  const key = Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: aes128gcm\0", 16));
  const nonce = Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: nonce\0", 12));
  const decipher = createDecipheriv("aes-128-gcm", key, nonce);
  decipher.setAuthTag(sealed.subarray(-16));
  const padded = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  return JSON.parse(padded.subarray(0, padded.lastIndexOf(2)).toString());
}

/** Checks the sender's signature (VAPID) and returns what it claims. */
export function readVapid(authorization: string) {
  const [, token, key] = /^vapid t=([^,]+), ?k=(.+)$/.exec(authorization)!;
  const [header, claims, signature] = token.split(".");
  const point = Buffer.from(key, "base64url");
  const jwk = { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") };
  const publicKey = createPublicKey({ key: jwk, format: "jwk" });
  const valid = verify("sha256", Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  return { valid, key, claims: JSON.parse(Buffer.from(claims, "base64url").toString()) as { aud: string; sub: string; exp: number } };
}

/** A stand-in for Apple's or Google's push service with one browser behind it. It answers with the next status, repeating the last one. */
export async function pushService(...statuses: number[]) {
  const browser = createECDH("prime256v1");
  browser.generateKeys();
  const auth = randomBytes(16);
  const received: Pushed[] = [];
  const service = { beforeAnswer: async () => {} };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", async () => {
      const status = statuses[Math.min(received.length, statuses.length - 1)];
      received.push({ headers: req.headers, message: decrypt(Buffer.concat(chunks), browser, auth) });
      await service.beforeAnswer();
      res.writeHead(status).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  open.push(server);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const subscription = { endpoint: `${origin}/${randomBytes(8).toString("hex")}`, keys: { p256dh: browser.getPublicKey("base64url"), auth: auth.toString("base64url") } };
  return Object.assign(service, { origin, subscription, received });
}

/** Call this in afterEach. */
export function closePushServices() {
  for (const server of open) {
    server.closeAllConnections();
    server.close();
  }
  open = [];
}

/**
 * Makes this browser subscribe to a stand-in, because a test browser has no push service of its own.
 * Only the subscription and the question for permission are faked. Lasts across page loads, like a real one.
 * Subscribing after the first one was given up gets the address in next.
 */
export async function fakePush(page: Page, subscription: { endpoint: string }, answer: NotificationPermission = "granted", next = subscription) {
  await page.addInitScript(
    ({ subscription, answer, next }) => {
      const KEY = "test-push";
      const USED = "test-push-used";
      const now = () => (localStorage.getItem(USED) === "2" ? next : subscription);
      const fake = () => ({ endpoint: now().endpoint, toJSON: now, unsubscribe: async () => (localStorage.removeItem(KEY), true) });
      const manager = {
        getSubscription: async () => (localStorage.getItem(KEY) ? fake() : null),
        subscribe: async (options: PushSubscriptionOptionsInit) => {
          await new Promise((done) => setTimeout(done, Number(localStorage.getItem("test-push-delay"))));
          localStorage.setItem(USED, localStorage.getItem(USED) ? "2" : "1");
          localStorage.setItem(KEY, String(options.applicationServerKey));
          return fake();
        },
      };
      Object.defineProperty(window, "PushManager", { value: class {}, configurable: true });
      Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", { get: () => manager, configurable: true });
      const ALLOWED = "test-push-permission";
      const FakeNotification = { requestPermission: async () => (localStorage.setItem(ALLOWED, answer), answer) };
      Object.defineProperty(FakeNotification, "permission", { get: () => localStorage.getItem(ALLOWED) ?? "default" });
      Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true });
    },
    { subscription, answer, next },
  );
}

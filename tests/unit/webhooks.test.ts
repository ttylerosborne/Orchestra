import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { taskRefs } from "@/lib/feed-refs";
import { retryDelay } from "@/lib/webhook-send";
import { newWebhookSecret, signWebhook, verifyWebhook } from "@/lib/webhook-signature";

const NOW = Date.UTC(2026, 11, 22, 12);
const secret = newWebhookSecret();
const body = '{"type":"mention.created"}';
const headers = signWebhook(secret, "delivery-1", body, NOW);

describe("webhook signatures", () => {
  it("match the recipe in docs/webhooks.md", () => {
    const key = Buffer.from(secret.replace("whsec_", ""), "base64");
    const expected = createHmac("sha256", key).update(`delivery-1.${NOW / 1000}.${body}`).digest("base64");
    expect(headers).toEqual({ "webhook-id": "delivery-1", "webhook-timestamp": String(NOW / 1000), "webhook-signature": `v1,${expected}` });
  });

  // The published example from the Standard Webhooks libraries, so other people's verifiers agree with ours.
  it("match the Standard Webhooks test vector", () => {
    const signed = signWebhook("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", '{"test": 2432232314}', 1614265330_000);
    expect(signed["webhook-signature"]).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });

  it("verify when untouched, also next to another signature", () => {
    expect(verifyWebhook(secret, headers, body, NOW)).toBe(true);
    expect(verifyWebhook(secret, { ...headers, "webhook-signature": `v1,abc ${headers["webhook-signature"]}` }, body, NOW)).toBe(true);
  });

  it.each([
    ["a changed body", secret, headers, `${body} `, NOW],
    ["another secret", newWebhookSecret(), headers, body, NOW],
    ["another id", secret, { ...headers, "webhook-id": "delivery-2" }, body, NOW],
    ["a refreshed timestamp", secret, { ...headers, "webhook-timestamp": String(NOW / 1000 + 1) }, body, NOW],
    ["a timestamp that isn't a number", secret, { ...headers, "webhook-timestamp": "soon" }, body, NOW],
    ["an empty signature", secret, { ...headers, "webhook-signature": "" }, body, NOW],
    ["another version", secret, { ...headers, "webhook-signature": headers["webhook-signature"].replace("v1", "v2") }, body, NOW],
    ["a replay after 5 minutes", secret, headers, body, NOW + 301_000],
    ["a date in the future", secret, headers, body, NOW - 301_000],
  ])("refuse %s", (_name, key, sent, text, now) => {
    expect(verifyWebhook(key, sent, text, now)).toBe(false);
  });

  it("still verify just inside the replay window", () => {
    expect(verifyWebhook(secret, headers, body, NOW + 299_000)).toBe(true);
  });
});

it("retries wait longer each time, then stop after the sixth attempt", () => {
  expect([1, 2, 3, 4, 5, 6, 7].map(retryDelay)).toEqual([60, 300, 1800, 7200, 28800, null, null]);
});

it("taskRefs finds task numbers in prose, once each", () => {
  expect(taskRefs("See #12 and **#3**, then #12. Not `#4`, page#5 or #6ab.")).toEqual([12, 3]);
});

it("taskRefs leaves out numbers inside links, as the feed does", () => {
  expect(taskRefs("Review [PR #22](https://example.com/pull/22) for #7")).toEqual([7]);
  expect(taskRefs("https://example.com/a?item=#12 and www.example.com/page-#13, then #8")).toEqual([8]);
});

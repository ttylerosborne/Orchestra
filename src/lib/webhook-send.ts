import { postOut, PrivateAddressError } from "./outgoing";
import { signWebhook } from "./webhook-signature";

export const SEND_TIMEOUT_MS = 10_000;

/** Seconds to wait after each failed attempt. After the attempt that follows the last one, we give up. */
const RETRY_DELAYS = [60, 5 * 60, 30 * 60, 2 * 3600, 8 * 3600];
export const MAX_ATTEMPTS = RETRY_DELAYS.length + 1;

/** Seconds until the next try, or null when that was the last one. */
export function retryDelay(attempts: number): number | null {
  return RETRY_DELAYS[attempts - 1] ?? null;
}

export type SendResult = {
  ok: boolean;
  status: number | null;
  error: string | null;
  /** Trying again can't help until Tyler changes something. */
  final?: boolean;
  /** Where to watch the run this started, for a Claude routine. */
  run_url?: string | null;
};

function reason(e: unknown, timeoutMs: number): string {
  if (e instanceof Error && e.name === "TimeoutError") return `No answer within ${timeoutMs / 1000} seconds`;
  if (e instanceof PrivateAddressError) return "That address leads to a private network, so nothing was sent";
  // Sending with fetch hides the code one level deeper.
  const { code: own, cause } = (e ?? {}) as { code?: unknown; cause?: { code?: unknown } };
  const code = own ?? cause?.code;
  return typeof code === "string" ? `Could not connect (${code})` : "Could not connect";
}

/** The result when no answer came at all. */
export function sendFailure(e: unknown, timeoutMs: number): SendResult {
  return { ok: false, status: null, error: reason(e, timeoutMs) };
}

/** Sends one signed request. Never throws: a dead receiver is an ordinary result. */
export async function sendWebhook(target: { url: string; secret: string; id: string }, payload: object): Promise<SendResult> {
  const body = JSON.stringify(payload);
  try {
    // Redirects are not followed: the signed message only goes to the address the owner entered.
    const status = await postOut(target.url, {
      headers: { "content-type": "application/json", "user-agent": "Orchestra-Webhooks", ...signWebhook(target.secret, target.id, body) },
      body,
      timeoutMs: SEND_TIMEOUT_MS,
    });
    const ok = status >= 200 && status < 300;
    return { ok, status, error: ok ? null : `The receiver answered ${status}` };
  } catch (e) {
    return sendFailure(e, SEND_TIMEOUT_MS);
  }
}

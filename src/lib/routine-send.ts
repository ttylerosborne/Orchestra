// Starts a Claude Code routine: https://platform.claude.com/docs/en/api/claude-code/routines-fire
// Unlike a webhook it is not signed. It carries the routine's own token, which can do nothing but start that routine.
import { redact } from "./failure";
import { sendFailure, type SendResult } from "./webhook-send";

/** Longer than a webhook gets, because the answer comes only once Claude has made the session. A retry after a timeout can start a second run. */
export const ROUTINE_TIMEOUT_MS = 15_000;

const HEADERS = {
  "content-type": "application/json",
  "user-agent": "Orchestra-Webhooks",
  "anthropic-version": "2023-06-01",
  // The API is a preview. Naming the version keeps its behavior the same when a newer one comes out.
  "anthropic-beta": "experimental-cc-routine-2026-04-01",
};

/** Answers that stay the same until Tyler changes something, so trying again would only hide the problem for hours. */
const NEEDS_TYLER: Record<number, string> = {
  400: "Claude refused to start the routine. Check that it is turned on",
  401: "Claude refused the routine's token. Make a new one in the routine and save it in Settings",
  403: "This Claude account isn't allowed to start routines",
  404: "Claude can't find the routine. Check its address in Settings",
};
const PASSING: Record<number, string> = {
  429: "Claude's limit on starting routines was reached",
  503: "Claude is overloaded",
};

/**
 * What the run is told. Only ids, not the message: the routine reads the message from Orchestra with its own key,
 * so someone who got hold of the token could start a run but not tell it what to do.
 */
export function routineText(mention: { mentionId: string; messageId: string } | "test"): string {
  if (mention === "test") return "test: true\nThis is a test from Orchestra's Settings. No mention is waiting.";
  return `mention_id: ${mention.mentionId}\nmessage_id: ${mention.messageId}`;
}

function runUrl(answer: unknown): string | null {
  const url = (answer as { claude_code_session_url?: unknown } | null)?.claude_code_session_url;
  return typeof url === "string" && url.length <= 500 && url.startsWith("https://claude.ai/") ? url : null;
}

function refusal(status: number, answer: unknown): string {
  const known = NEEDS_TYLER[status] ?? PASSING[status];
  const said = (answer as { error?: { message?: unknown } } | null)?.error?.message;
  const why = typeof said === "string" ? redact(said).slice(0, 200) : "";
  return `${known ?? `Claude answered ${status}`}${why && ` (${why})`}`;
}

/** Starts one run. Never throws, like sendWebhook. */
export async function startRoutine(target: { url: string; token: string }, text: string): Promise<SendResult> {
  try {
    const res = await fetch(target.url, {
      method: "POST",
      headers: { ...HEADERS, authorization: `Bearer ${target.token}` },
      body: JSON.stringify({ text }),
      redirect: "manual", // the token only goes to the address Tyler entered
      cache: "no-store",
      signal: AbortSignal.timeout(ROUTINE_TIMEOUT_MS),
    });
    // Once the status is in, the run has started or it hasn't. A broken body must not turn a started run into a retry.
    const answer: unknown = await res.json().catch(() => null);
    if (res.ok) return { ok: true, status: res.status, error: null, run_url: runUrl(answer) };
    return { ok: false, status: res.status, error: refusal(res.status, answer), final: res.status in NEEDS_TYLER };
  } catch (e) {
    return sendFailure(e, ROUTINE_TIMEOUT_MS);
  }
}

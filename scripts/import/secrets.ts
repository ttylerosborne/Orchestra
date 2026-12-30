// Looks for passwords and keys in a backup, so one that wasn't cleaned is never imported. These are the rules of
// scripts/scrub.py in the private backup repo, which does the cleaning. Keep the two the same.

const LABEL =
  "(?:pass\\s?(?:word|code|phrase)|passwd|pwd|pw|pin(?:\\s?(?:code|number))?|api[ _-]?key|secret(?:[ _-]?key)?|" +
  "client[ _-]?secret|(?:access|auth|api|bearer|refresh)[ _-]?token|recovery (?:code|key)s?|backup codes?|" +
  "security (?:code|answer)|cvv|cvc|(?:account|acct|routing|card)(?: (?:number|no\\.?|#))|ssn|social security(?: number)?)";
const LABELLED = new RegExp(`(?<![\\w-])${LABEL}[*_\`"']*\\s*(?:[:=|]|\\bis\\b)[*_\`"'|\\s\\\\]*([^\\s|*\`"'<>,\\\\]{3,})`, "gi");
const NEXT_LINE = new RegExp(`^[\\s*_\`#>-]*${LABEL}[*_\`]*:?[ \\t]*\\n+[\\s*_\`>-]*([^\\s|*\`"'<>,\\\\]{4,})[*_\`]*[ \\t]*$`, "gim");
const TOKENS = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bpk_\d+_[A-Z0-9]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bEAAA[A-Za-z0-9_-]{40,}/g,
  /\bsq0[a-z]{3}-[A-Za-z0-9_-]{20,}/g,
  /\bsbp_[a-f0-9]{30,}/g,
  /\bsb_secret_[A-Za-z0-9_-]{16,}/g,
  /\bvc[pkrai]_[A-Za-z0-9]{20,}/g,
  /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(?<=:\/\/)[^\s/:@]+:[^\s/@]+(?=@)/g,
  /\b\d{3}-\d{2}-\d{4}\b/g,
];
const QUERY = /[?&](?:token|authz_token|key|api_key|apikey|secret|password|sig|signature|access_token|code)=([^&\s"')\]>]{8,})/gi;
const CARD = /(?<![\d.-])(?:\d[ -]?){12,18}\d(?![\d-])/g;
const CARD_SHAPE = /^(?:4(?:\d{12}|\d{15}|\d{18})|(?:5[1-5]|2[2-7])\d{14}|3[47]\d{13}|3[068]\d{12}|6\d{15})$/;
const PLAIN = new Set(
  ("the and for not manager reset changed none null true false required todo tbd yes your you stored saved needed only in set now still " +
    "same n/a removed").split(" "),
);
// Values that look like numbers or tokens but are ClickUp's own ids and dates.
const ID_KEY = /(?:^|_)(?:id|ids|date|url|orderindex|order_index|size|hash|color)(?:$|_)|^(?:date|start|parent)/i;

function isCard(text: string): boolean {
  const digits = text.replace(/\D/g, "");
  if (!CARD_SHAPE.test(digits)) return false;
  const sum = [...digits].reverse().reduce((total, d, i) => total + (i % 2 ? (Number(d) * 2 > 9 ? Number(d) * 2 - 9 : Number(d) * 2) : Number(d)), 0);
  return sum % 10 === 0;
}

/** The secrets in one text. Never print these. */
export function secretsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const rx of [LABELLED, NEXT_LINE]) {
    for (const m of text.matchAll(rx)) {
      const value = m[1].replace(/[.;)]+$/, "");
      if (value.length >= 3 && !PLAIN.has(value.toLowerCase().replace(/^[():]+|[():]+$/g, "")) && !/^(?:\[removed|http|\{\{|<)/.test(value)) out.add(value);
    }
  }
  for (const rx of TOKENS) for (const [found] of text.matchAll(rx)) if (!found.includes("[removed, see password manager]")) out.add(found);
  for (const m of text.matchAll(QUERY)) if (!m[1].startsWith("[removed")) out.add(m[1]);
  for (const [found] of text.matchAll(CARD)) if (isCard(found) && !/^1\d{12}$/.test(found)) out.add(found);
  return out;
}

const isStructural = (key: string, value: string) => ID_KEY.test(key) && !value.includes("?");

function walk(node: unknown, key: string, texts: string[], ids: Set<string>) {
  if (typeof node === "string") {
    if (isStructural(key, node)) ids.add(node);
    if (!isStructural(key, node) || /\s/.test(node)) texts.push(node);
  } else if (Array.isArray(node)) {
    // Rich text comes in pieces ("Password: " in bold, then the value), so read the pieces joined up too.
    const joined = node.map((x) => (typeof x?.text === "string" ? x.text : typeof x?.insert === "string" ? x.insert : "")).join("");
    if (joined) texts.push(joined);
    for (const item of node) walk(item, key, texts, ids);
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) walk(v, k, texts, ids);
  }
}

/** Whether a file from the backup, already parsed, still has something in it that looks like a secret. */
export function hasSecrets(json: unknown): boolean {
  const texts: string[] = [];
  const ids = new Set<string>();
  walk(json, "", texts, ids);
  return texts.some((text) => [...secretsIn(text)].some((found) => !ids.has(found)));
}

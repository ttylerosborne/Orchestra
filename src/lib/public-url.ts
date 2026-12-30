// Which addresses may be saved for the server to send to. The browser loads this too, so it uses nothing from Node.
// src/lib/outgoing.ts checks where the address leads each time something is sent.

/** Only with `npm run dev` and in tests, to try out a receiver there. On the live site it would mean the server itself. */
export const allowsLocalTargets = () => process.env.NODE_ENV !== "production" || Boolean(process.env.E2E);

/** https, or http on this computer where that is allowed. */
export function isSendableUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, username, password } = new URL(value);
  if (username || password) return false;
  return protocol === "https:" || (protocol === "http:" && allowsLocalTargets() && ["localhost", "127.0.0.1"].includes(hostname));
}

// Requests from the server to an address that someone typed in or a browser handed over: webhooks and push services.
// Such an address may only lead to the public internet, so it can't be used to reach what only the server can see.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { allowsLocalTargets } from "./public-url";

const PRIVATE_V4: [network: string, bits: number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // shared by a provider's customers
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // includes where cloud machines read about themselves
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];
const privateV4 = new BlockList();
for (const [network, bits] of PRIVATE_V4) privateV4.addSubnet(network, bits, "ipv4");

// Everything public in IPv6 is in 2000::/3. These parts of it are for documents, or carry an IPv4 address inside.
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const notPublicV6 = new BlockList();
notPublicV6.addSubnet("2001::", 32, "ipv6");
notPublicV6.addSubnet("2001:db8::", 32, "ipv6");
notPublicV6.addSubnet("2002::", 16, "ipv6");
notPublicV6.addSubnet("3fff::", 20, "ipv6");

export function isPublicIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !privateV4.check(ip, "ipv4");
  return kind === 6 && publicV6.check(ip, "ipv6") && !notPublicV6.check(ip, "ipv6");
}

export class PrivateAddressError extends Error {
  readonly name = "PrivateAddressError";
  constructor() {
    super("That address leads to a private network");
  }
}

type Resolve = (hostname: string, options: { all: true; family?: number | "IPv4" | "IPv6"; hints?: number }, done: (e: NodeJS.ErrnoException | null, found: LookupAddress[]) => void) => void;

/** Looks a name up and refuses it if any answer is private. The connection uses this same answer, so it can't change in between. */
export function publicLookup(resolve: Resolve = dnsLookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { family: options.family, hints: options.hints, all: true }, (e, found) => {
      if (e) return callback(e, "", 0);
      if (!found.length || !found.every((a) => isPublicIp(a.address))) return callback(new PrivateAddressError(), "", 0);
      if (options.all) callback(null, found);
      else callback(null, found[0].address, found[0].family);
    });
  };
}

/** Posts and gives back the status. Never follows a redirect, and never reads the answer. Throws a TimeoutError after timeoutMs. */
export function postOut(address: string, { headers, body, timeoutMs }: { headers: Record<string, string>; body: string | Uint8Array; timeoutMs: number }): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = new URL(address);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const local = allowsLocalTargets() && ["localhost", "127.0.0.1"].includes(host);
    if (url.protocol !== "https:" && !local) return reject(new PrivateAddressError());
    // A number instead of a name is never looked up, so it is checked here.
    if (!local && isIP(host) && !isPublicIp(host)) return reject(new PrivateAddressError());

    const signal = AbortSignal.timeout(timeoutMs);
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(url, {
      method: "POST",
      headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
      agent: false, // a connection of its own, so none is reused without a check
      signal,
      ...(local ? {} : { lookup: publicLookup() }),
    });
    // Stays on after the answer, because cutting the connection off can still raise an error.
    req.on("error", (e) => reject(signal.aborted ? signal.reason : e));
    // Some answers, like a switch to another protocol, only close the connection. Does nothing once there is a result.
    req.on("close", () => reject(signal.aborted ? signal.reason : new Error("The connection closed without an answer")));
    req.on("response", (res) => {
      resolve(res.statusCode ?? 0);
      res.destroy();
    });
    req.end(body);
  });
}

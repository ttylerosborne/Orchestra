import { createServer, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPublicIp, postOut, PrivateAddressError, publicLookup } from "@/lib/outgoing";
import { sendWebhook } from "@/lib/webhook-send";
import { newWebhookSecret } from "@/lib/webhook-signature";

const send = (address: string, timeoutMs = 2000) => postOut(address, { headers: { "x-test": "1" }, body: "caf\u00e9", timeoutMs });

let server: Server | undefined;
let raw: TcpServer | undefined;
afterEach(() => {
  vi.unstubAllEnvs();
  server?.closeAllConnections();
  server?.close();
  server = undefined;
  raw?.close();
  raw = undefined;
});

async function listen(status: number | "hang") {
  const received: { headers: Record<string, unknown>; body: string }[] = [];
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      received.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
      if (status !== "hang") res.writeHead(status, { location: "/elsewhere" }).end("x".repeat(100_000));
    });
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  return { port: (server.address() as AddressInfo).port, received };
}

describe("isPublicIp", () => {
  it.each(["8.8.8.8", "172.15.255.255", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "2a00:1450:4001::200e"])("takes %s", (ip) => expect(isPublicIp(ip)).toBe(true));

  it.each([
    "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "127.8.8.8", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fc00::1", "fd00:ec2::254", "ff02::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "2001:db8::1", "2002:7f00:1::", "", "example.com",
  ])("refuses %s", (ip) => expect(isPublicIp(ip)).toBe(false));
});

describe("publicLookup", () => {
  const ask = (answers: string[], all: boolean) =>
    new Promise<unknown>((resolve) =>
      publicLookup((_host, _options, done) => done(null, answers.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))))(
        "agent.example", { all }, (e, address) => resolve(e ?? address)),
    );

  it("gives the connection the very answer that was checked", async () => {
    expect(await ask(["8.8.8.8"], false)).toBe("8.8.8.8");
    expect(await ask(["8.8.8.8", "2606:4700::1111"], true)).toEqual([{ address: "8.8.8.8", family: 4 }, { address: "2606:4700::1111", family: 6 }]);
  });

  it("refuses a name when any of its addresses is private, or it has none", async () => {
    for (const answers of [["10.0.0.5"], ["8.8.8.8", "169.254.169.254"], ["::1"], []]) {
      for (const all of [true, false]) expect(await ask(answers, all), answers.join()).toBeInstanceOf(PrivateAddressError);
    }
  });
});

describe("postOut", () => {
  it("sends the body and its length, gives the status, and doesn't follow a redirect", async () => {
    const { port, received } = await listen(302);
    expect(await send(`http://127.0.0.1:${port}/hook`)).toBe(302);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ body: "caf\u00e9", headers: { "x-test": "1", "content-length": "5" } });
  });

  it("gives up on a receiver that doesn't answer", async () => {
    const { port } = await listen("hang");
    await expect(send(`http://localhost:${port}/`, 200)).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it.each([
    ["switches to another protocol", "HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n"],
    ["hangs up", ""],
    ["talks nonsense", "hello\r\n\r\n"],
  ])("always comes to an end when the receiver %s", async (_name, answer) => {
    raw = createTcpServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", () => socket.end(answer));
    });
    await new Promise<void>((done) => raw!.listen(0, "127.0.0.1", done));
    await expect(send(`http://127.0.0.1:${(raw.address() as AddressInfo).port}/`, 1000)).rejects.toBeInstanceOf(Error);
  });

  it("reaches nothing on this computer from the live site", async () => {
    const { port, received } = await listen(200);
    vi.stubEnv("NODE_ENV", "production");
    for (const host of ["127.0.0.1", "localhost"]) {
      for (const scheme of ["http", "https"]) await expect(send(`${scheme}://${host}:${port}/`), `${scheme}://${host}`).rejects.toBeInstanceOf(PrivateAddressError);
    }
    expect(received).toEqual([]);
  });

  // Written in other ways, these are still the same addresses.
  it.each(["https://169.254.169.254/latest", "https://2130706433/", "https://0x7f.1/", "https://10.0.0.1:8443/", "https://[::1]/", "https://[::ffff:10.0.0.1]/", "http://example.com/"])("refuses %s", async (address) => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(send(address)).rejects.toBeInstanceOf(PrivateAddressError);
  });
});

it("a webhook to a private address fails with a reason Tyler can read", async () => {
  const result = await sendWebhook({ url: "https://192.168.1.10/hook", secret: newWebhookSecret(), id: "1" }, {});
  expect(result).toEqual({ ok: false, status: null, error: "That address leads to a private network, so nothing was sent" });
});

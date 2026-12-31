import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

let open: Server[] = [];

export type Received = { headers: IncomingMessage["headers"]; body: string };

type Answer = number | "hang" | { status: number; json: unknown };

/** A stand-in for an agent's server. It answers each request with the next answer, repeating the last one. */
export async function receiver(...answers: Answer[]) {
  const received: Received[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const answer = answers[Math.min(received.length, answers.length - 1)];
      received.push({ headers: req.headers, body });
      if (answer === "hang") return;
      if (typeof answer === "object") res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.json));
      else res.writeHead(answer, { location: "/elsewhere" }).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  open.push(server);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`, received };
}

/** Call this in afterEach. */
export function closeReceivers() {
  for (const server of open) {
    server.closeAllConnections();
    server.close();
  }
  open = [];
}

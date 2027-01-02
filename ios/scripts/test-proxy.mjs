// Stands between the simulator and the test server, so a test can "pull the plug":
//   node ios/scripts/test-proxy.mjs <port to listen on> <port of Orchestra>
// POST /__test/down drops every connection until POST /__test/up.
import http from "node:http";

const [listen, target] = process.argv.slice(2).map(Number);
let down = false;

http
  .createServer((req, res) => {
    if (req.method === "POST" && req.url.startsWith("/__test/")) {
      down = req.url.endsWith("/down");
      return res.writeHead(204).end();
    }
    if (down) return req.socket.destroy();
    const onward = http.request({ host: "localhost", port: target, method: req.method, path: req.url, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.rawHeaders);
      answer.pipe(res);
    });
    onward.on("error", () => res.destroy());
    res.on("close", () => onward.destroy());
    req.pipe(onward);
  })
  .listen(listen, () => console.log(`Listening on ${listen}, passing on to ${target}`));

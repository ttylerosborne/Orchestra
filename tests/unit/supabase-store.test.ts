import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { SupabaseStore } from "@/lib/storage/supabase";

// Supabase can't run in CI, so this small stand-in answers the Storage calls the store makes.
let server: Server;
let base: string;
let bucket: Record<string, unknown> | null;
let calls: string[];
let missingReply: [number, object];
const objects = new Map<string, Buffer>();

const body = async (req: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const p of req) parts.push(p as Buffer);
  return Buffer.concat(parts);
};

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = req.url!.replace("/storage/v1", "");
    calls.push(`${req.method} ${url}`);
    const send = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    const missing = () => send(...missingReply);
    const data = await body(req);
    if (url === "/bucket/orchestra-files") return bucket ? send(200, bucket) : missing();
    if (url === "/bucket") {
      bucket = JSON.parse(data.toString());
      return send(200, { name: "orchestra-files" });
    }
    if (url.startsWith("/object/upload/sign/")) return send(200, { url: `${url}?token=up` });
    if (url.startsWith("/object/sign/")) return send(200, { signedURL: `${url}?token=down` });
    const name = url.replace("/object/orchestra-files/", "");
    if (req.method === "POST") {
      objects.set(name, data);
      return send(200, { Key: name, Id: "1" });
    }
    const found = objects.get(name);
    return found ? res.writeHead(200).end(found) : missing();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());
beforeEach(() => {
  bucket = null;
  missingReply = [400, { statusCode: "404", error: "not_found", message: "Object not found" }];
  calls = [];
  objects.clear();
});

const store = () => new SupabaseStore(base, "sb_secret_test");

it("makes a private bucket with the size and type limits on first use, once", async () => {
  const s = store();
  await Promise.all([s.uploadTarget("a", "image/png"), s.uploadTarget("b", "image/png")]);
  expect(bucket).toMatchObject({ public: false, file_size_limit: 10 * 1024 * 1024 });
  expect(bucket!.allowed_mime_types).toContain("application/pdf");
  expect(calls.filter((c) => c === "POST /bucket")).toHaveLength(1);
});

it("refuses to use a public bucket", async () => {
  bucket = { id: "orchestra-files", public: true };
  await expect(store().put("a", new Uint8Array([1]), "image/png")).rejects.toThrow("public");
});

it("saves and reads bytes", async () => {
  const s = store();
  await s.put("2026/x", new Uint8Array([1, 2, 3]), "image/png");
  expect(await s.read("2026/x")).toEqual(new Uint8Array([1, 2, 3]));
});

it.each([
  ["a 400 that says 404", 400, { statusCode: "404", error: "not_found", message: "Object not found" }],
  ["a plain 404", 404, { message: "Object not found" }],
  ["a code", 400, { code: "NoSuchKey", message: "Object not found" }],
])("gives null for a missing file, reported as %s", async (_label, status, data) => {
  bucket = { id: "orchestra-files", public: false };
  missingReply = [status, data];
  expect(await store().read("2026/nope")).toBeNull();
});

it("doesn't mistake a refused key for a missing file", async () => {
  bucket = { id: "orchestra-files", public: false };
  missingReply = [403, { statusCode: "403", error: "Unauthorized", message: "Invalid key" }];
  await expect(store().read("2026/x")).rejects.toThrow("Invalid key");
});

it("gives upload and download links, with accents in the name encoded once", async () => {
  const s = store();
  expect(await s.uploadTarget("2026/x", "image/png")).toEqual({
    url: `${base}/storage/v1/object/upload/sign/orchestra-files/2026/x?token=up`,
    method: "PUT",
    headers: { "content-type": "image/png" },
  });
  const url = await s.downloadUrl("2026/x", "image/png", "Résumé 1.pdf");
  expect(new URL(url).searchParams.get("download")).toBe("Résumé 1.pdf");
  expect(new URL(await s.downloadUrl("2026/x", "image/png")).searchParams.has("download")).toBe(false);
});

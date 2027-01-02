import { readdirSync } from "node:fs";
import type { NextConfig } from "next";

// Sent with every response. Pages also get a content security policy from src/proxy.ts,
// which needs a fresh nonce per request and so can't be set here.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

// Every page is behind a login and shows live data, so pages render on each
// request. Cache Components is left off on purpose for now.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Built into the code, so the health check can tell whether the database has every migration this version needs.
  env: { MIGRATIONS: readdirSync("db/migrations").filter((f) => f.endsWith(".sql")).join(",") },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Claude opens the connect screen (and the password screen before it) in a window of its own, and has to be
      // able to tell when that window is done. "same-origin" would cut the two apart.
      { source: "/oauth/authorize", headers: [{ key: "Cross-Origin-Opener-Policy", value: "unsafe-none" }] },
      { source: "/login", has: [{ type: "query", key: "next", value: "/oauth/authorize.*" }], headers: [{ key: "Cross-Origin-Opener-Policy", value: "unsafe-none" }] },
      // API responses are data, never a page, so nothing in them may load or run anything.
      { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }] },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

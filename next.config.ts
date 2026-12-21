import type { NextConfig } from "next";

// Every page is behind a login and shows live data, so pages render on each
// request. Cache Components is left off on purpose for now.
const nextConfig: NextConfig = {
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

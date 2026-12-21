import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

// Static export served by Cloudflare Workers static assets (MASTER-PLAN §2).
const nextConfig: NextConfig = {
  ...(process.env.NODE_ENV === "development"
    ? {
        async rewrites() {
          // Cloudflare resolves directory indexes automatically. next dev serves files literally.
          const routes: string[] = JSON.parse(readFileSync("public/assets/routes.json", "utf8"));
          return routes.map((source) => ({ source, destination: source + "index.html" }));
        },
      }
    : { output: "export" as const }),
  trailingSlash: true,
  images: { unoptimized: true },
  transpilePackages: ["@leadbase/ui"],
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

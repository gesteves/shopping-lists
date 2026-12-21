import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";

/** The Google avatars. */
const AVATARS = "https://*.googleusercontent.com";

/**
 * The CSP. The pages are static with holes (Cache Components), thus a nonce
 * is not possible, and the inline scripts of Next.js need 'unsafe-inline'.
 * It stops scripts from other hosts, and requests to other hosts.
 */
const CSP = [
  "default-src 'self'",
  // React needs eval only in development.
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${AVATARS}`,
  // Web Awesome fetches its system icons from data: URLs. The service worker
  // fetches the avatars.
  `connect-src 'self' data: ${AVATARS}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * Security headers for all routes (#102). No page (for example, the OAuth
 * consent page) can be framed.
 * HSTS has no `includeSubDomains`: other hosts use the zone.
 */
export const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), screen-wake-lock=(self)",
  },
];

const nextConfig: NextConfig = {
  // The Docker image runs the standalone server (#3).
  output: "standalone",
  poweredByHeader: false,
  // better-sqlite3 is a native module. Do not bundle it.
  serverExternalPackages: ["better-sqlite3"],
  // CLAUDE.md has the agent rules. Do not write AGENTS.md.
  agentRules: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The service worker (#10): public/sw.js, from scripts/build-sw.mjs. At
  // the root, its scope is the whole app. The Cloudflare cache rule skips
  // /sw.js, and the browser must check it again at each load: no-cache.
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Content-Type", value: "text/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;

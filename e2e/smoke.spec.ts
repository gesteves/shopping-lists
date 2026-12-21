import { expect, test } from "./fixtures";
import { copy } from "../src/copy";

// The sign-in page: e2e/theme.spec.ts loads it, in light and dark.

test(
  "robots.txt needs no session and stops all crawlers",
  { tag: "@once" },
  async ({ request }) => {
    const res = await request.get("/robots.txt", { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/plain");
    const lines = (await res.text()).split("\n").map((l) => l.trim());
    expect(lines).toContain("User-Agent: *");
    expect(lines).toContain("Disallow: /");
  },
);

test(
  "the health check needs no session",
  { tag: "@once" },
  async ({ request }) => {
    for (const path of ["/api/health", "/api/health/live"]) {
      const res = await request.get(path);
      expect(res.status()).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    }
  },
);

test(
  "the Home Screen files need no session",
  { tag: "@once" },
  async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    // What an install needs.
    const manifest = await res.json();
    expect(manifest).toMatchObject({
      name: copy.app.name,
      short_name: copy.app.shortName,
      start_url: "/",
      display: "standalone",
    });
    const sizes = (purpose: string) =>
      manifest.icons
        .filter((i: { purpose?: string }) => (i.purpose ?? "any") === purpose)
        .map((i: { sizes: string }) => i.sizes);
    expect(sizes("any")).toEqual(
      expect.arrayContaining(["192x192", "512x512"]),
    );
    expect(sizes("maskable")).toContain("512x512");

    const icons = manifest.icons.map((i: { src: string }) => i.src);
    for (const path of new Set(["/apple-icon.png", ...icons])) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(200);
      expect(res.headers()["content-type"], path).toBe("image/png");
    }
  },
);

test(
  "each response has the security headers",
  { tag: "@once" },
  async ({ request }) => {
    for (const path of [
      "/sign-in",
      "/api/health",
      "/oauth/consent",
      "/sw.js",
    ]) {
      const res = await request.get(path, { maxRedirects: 0 });
      const headers = res.headers();
      expect(headers["x-frame-options"], path).toBe("DENY");
      const csp = headers["content-security-policy"];
      for (const rule of [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ]) {
        expect(csp.split("; "), path).toContain(rule);
      }
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(headers["referrer-policy"], path).toBe(
        "strict-origin-when-cross-origin",
      );
      expect(headers["strict-transport-security"], path).toContain("max-age=");
      expect(headers["permissions-policy"], path).toContain("camera=()");
      expect(headers["x-powered-by"], path).toBeUndefined();
    }
  },
);

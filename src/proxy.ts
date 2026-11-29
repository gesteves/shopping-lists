import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

// An optimistic check for the pages: it looks only for the session cookie.
// Pages must also call requireUser() (`src/lib/session.ts`).
//
// The proxy does not run on /api (#175). Each API route calls
// requireApiUser(), which gives the same 401. And Next.js copies the body of
// a request that goes through the proxy: then a client that leaves during
// the request (a keepalive presence POST at pagehide) gave an uncaught
// "aborted" error.

/** Paths that do not need a session. */
const PUBLIC_PATHS = [
  "/sign-in",
  // OAuth metadata and the MCP endpoint (#18). /mcp checks its own bearer
  // token (src/server/mcp/auth.ts).
  "/.well-known",
  "/mcp",
  // The service worker and its offline page (#10).
  "/sw.js",
  "/~offline",
];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname) || getSessionCookie(request)) {
    return NextResponse.next();
  }
  return NextResponse.redirect(new URL("/sign-in", request.url));
}

export const config = {
  // Do not run on the API, build assets, and static files.
  matcher: [
    "/((?!api(?:/|$)|_next/static|_next/image|favicon\\.ico|.*\\.(?:png|svg|ico|webmanifest|txt)$).*)",
  ],
};

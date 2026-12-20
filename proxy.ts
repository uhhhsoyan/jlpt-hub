import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, isPublicPath, loginHref, readAuthConfig, verifySessionToken } from "@/lib/auth-core";

/**
 * Optimistic login check (docs: guides/authentication, "Optimistic checks with Proxy"). It
 * only reads the cookie; the real gate is requireSession() and friends in lib/auth.ts, called
 * by every page, server action and route handler, because a matcher change or a moved server
 * action can silently drop proxy coverage.
 *
 * Signed out: a GET/HEAD is redirected to /login?next=<path>; anything else (a server action
 * POST, an export request) gets a plain 401, since redirecting a POST to the login page
 * would only replay it there.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  const auth = readAuthConfig();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (auth.ok && verifySessionToken(token, auth.config.secret)) return NextResponse.next();

  if (request.method === "GET" || request.method === "HEAD") {
    return NextResponse.redirect(new URL(loginHref(`${pathname}${search}`), request.url));
  }
  return new NextResponse("Not signed in.\n", {
    status: 401,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

export const config = {
  // Skip Next's build assets, image optimizer and the favicon before the function even runs;
  // isPublicPath() covers the rest (public/ files, /mcp, /api/cron/*, /login).
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

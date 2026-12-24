/**
 * Which paths stay public, and where to send a visitor after signing in. Pure: no Next.js
 * imports and no path aliases, so it unit-tests under plain `node --test` and the proxy
 * (Node.js runtime) can use it as is. Sessions themselves are Better Auth's (lib/auth.ts).
 */
import { LOGIN_PATH } from "./nav.ts";

export { LOGIN_PATH };

/**
 * Where to go after signing in: `raw` when it is a same-origin path, else "/". Rejects
 * protocol-relative ("//evil.example") and backslash forms ("/\evil.example", which browsers
 * read as "//"), anything with control characters, and the login page itself.
 */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (raw.includes("\\") || /[\u0000-\u001f\u007f]/.test(raw)) return "/";
  if (raw === LOGIN_PATH || raw.startsWith(`${LOGIN_PATH}?`) || raw.startsWith(`${LOGIN_PATH}/`)) return "/";
  return raw;
}

/** `/login`, carrying the page to return to (a safe path; "/" is left off). Slashes stay readable. */
export function loginHref(next?: string | null): string {
  const target = safeNextPath(next);
  if (target === "/") return LOGIN_PATH;
  return `${LOGIN_PATH}?next=${encodeURIComponent(target).replace(/%2F/gi, "/")}`;
}

/**
 * Paths that never need a session: the login page; Better Auth's own endpoints under
 * `/api/auth/` (sign-in, get-session and friends check credentials themselves); `/mcp` and
 * `/api/cron/*`, which check their own bearer tokens; OAuth/well-known discovery (claude.ai's
 * connector probes it on the host, and must keep getting the plain 404 it gets today, not a
 * login page); Next's own assets; and files from public/ (anything whose last segment has an
 * extension, such as /sources/genki.jpg or /practice/<id>/1.jpg). Pages are still gated by
 * requireSession(), so a page reached through one of these rules (a slug with a dot) is not
 * exposed.
 */
export function isPublicPath(pathname: string): boolean {
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (under(LOGIN_PATH) || under("/mcp")) return true;
  if (pathname.startsWith("/api/auth/") || pathname.startsWith("/api/cron/")) return true;
  if (pathname.startsWith("/.well-known/")) return true;
  if (pathname.startsWith("/_next/") || pathname === "/favicon.ico") return true;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return /\.[A-Za-z0-9]+$/.test(last);
}

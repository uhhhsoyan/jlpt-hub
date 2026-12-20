/**
 * The pure half of the app's login: the env it needs, the signed session token, the password
 * check, and which paths stay public. No Next.js imports and no path aliases, so it
 * unit-tests under plain `node --test` and the proxy (Node.js runtime) can use it as is.
 * lib/auth.ts wires it to cookies and redirects.
 *
 * One user, one password (HUB_PASSWORD). A session is a cookie holding
 * `<issuedAt>.<signature>`: issuedAt in Unix seconds, signature = HMAC-SHA256 over a
 * versioned message with SESSION_SECRET, base64url. Nothing is stored server-side, so
 * signing out clears the cookie on that browser only; rotating SESSION_SECRET signs every
 * browser out.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { LOGIN_PATH } from "./nav.ts";

export { LOGIN_PATH };

export const SESSION_COOKIE = "jlpt-hub-session";
/** 90 days: one learner on their own phone; signing in again every few days helps no one. */
export const SESSION_MAX_AGE_S = 60 * 60 * 24 * 90;
/** Tolerated clock skew for a token "issued in the future" (several instances, one cookie). */
const FUTURE_SKEW_S = 60;
const TOKEN_MESSAGE_PREFIX = "jlpt-hub-session.v1.";
const TOKEN_RE = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

export const PASSWORD_ENV = "HUB_PASSWORD";
export const SECRET_ENV = "SESSION_SECRET";

export interface AuthConfig {
  password: string;
  secret: string;
}

export type AuthConfigResult = { ok: true; config: AuthConfig } | { ok: false; missing: string[] };

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Both env vars, or the names of the missing ones. Blank counts as missing: with either
 * unset nobody can sign in (fail closed), and the login page says which one to set.
 */
export function readAuthConfig(env: Env = process.env): AuthConfigResult {
  const password = env[PASSWORD_ENV] ?? "";
  const secret = env[SECRET_ENV] ?? "";
  const missing: string[] = [];
  if (!password.trim()) missing.push(PASSWORD_ENV);
  if (!secret.trim()) missing.push(SECRET_ENV);
  if (missing.length) return { ok: false, missing };
  return { ok: true, config: { password, secret } };
}

function hmac(secret: string, message: string): Buffer {
  return createHmac("sha256", secret).update(message).digest();
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** A fresh session token issued at `issuedAt` (Unix seconds, default now). */
export function signSessionToken(secret: string, issuedAt: number = nowSeconds()): string {
  if (!secret) throw new Error(`${SECRET_ENV} is not set; cannot sign a session.`);
  if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) throw new Error(`Invalid issuedAt: ${issuedAt}`);
  const sig = hmac(secret, `${TOKEN_MESSAGE_PREFIX}${issuedAt}`).toString("base64url");
  return `${issuedAt}.${sig}`;
}

export interface SessionPayload {
  /** Unix seconds. */
  issuedAt: number;
}

/**
 * The token's payload when it is well formed, signed with `secret`, not expired and not
 * issued in the future; otherwise null. The signature is compared in constant time.
 */
export function verifySessionToken(
  token: string | null | undefined,
  secret: string,
  now: number = nowSeconds(),
): SessionPayload | null {
  if (!token || !secret) return null;
  const m = TOKEN_RE.exec(token);
  if (!m) return null;
  const issuedAt = Number(m[1]);
  // Compared as text, so a non-canonical base64url spelling of the right bytes fails too.
  const given = Buffer.from(m[2]);
  const expected = Buffer.from(hmac(secret, `${TOKEN_MESSAGE_PREFIX}${issuedAt}`).toString("base64url"));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (issuedAt > now + FUTURE_SKEW_S) return null;
  if (now - issuedAt >= SESSION_MAX_AGE_S) return null;
  return { issuedAt };
}

/**
 * Whether `input` is the password. Both sides are HMACed first so the constant-time compare
 * sees equal lengths whatever was typed. An empty expected password never matches.
 */
export function passwordMatches(input: string, expected: string, secret: string): boolean {
  if (!expected || !secret) return false;
  return timingSafeEqual(hmac(secret, `pw.${input}`), hmac(secret, `pw.${expected}`));
}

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
 * Paths that never need a session: the login page; `/mcp` and `/api/cron/*`, which check
 * their own bearer tokens; OAuth/well-known discovery (claude.ai's connector probes it on
 * the host, and must keep getting the plain 404 it gets today, not a login page); Next's own
 * assets; and files from public/ (anything whose last segment has an extension, such as
 * /sources/genki.jpg or /practice/<id>/1.jpg). Pages are still gated by requireSession(),
 * so a page reached through one of these rules (a slug with a dot) is not exposed.
 */
export function isPublicPath(pathname: string): boolean {
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (under(LOGIN_PATH) || under("/mcp")) return true;
  if (pathname.startsWith("/api/cron/")) return true;
  if (pathname.startsWith("/.well-known/")) return true;
  if (pathname.startsWith("/_next/") || pathname === "/favicon.ico") return true;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return /\.[A-Za-z0-9]+$/.test(last);
}

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  path: "/",
  maxAge: SESSION_MAX_AGE_S,
} as const;

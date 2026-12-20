/**
 * The real gate for the app's login (proxy.ts is only the optimistic redirect). Every page
 * calls requireSession(), every server action requireActionSession(), every route handler
 * requireRouteSession(). The token, password and path rules live in lib/auth-core.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import {
  SESSION_COOKIE,
  SESSION_COOKIE_OPTIONS,
  loginHref,
  readAuthConfig,
  signSessionToken,
  verifySessionToken,
  type SessionPayload,
} from "./auth-core";

export type Session = SessionPayload;

/** Thrown by requireActionSession(): a server action cannot redirect its caller meaningfully. */
export class UnauthorizedError extends Error {
  constructor() {
    super("Not signed in. Reload the page and sign in again.");
    this.name = "UnauthorizedError";
  }
}

/**
 * The current session, or null when there is no cookie, it does not verify, it has expired,
 * or the login env vars are unset (fail closed). Memoized per request.
 */
export const getSession = cache(async (): Promise<Session | null> => {
  const auth = readAuthConfig();
  if (!auth.ok) return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return verifySessionToken(token, auth.config.secret);
});

/** For pages: the session, or a redirect to /login that returns to `nextPath` afterwards. */
export async function requireSession(nextPath: string): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(loginHref(nextPath));
  return session;
}

/** For server actions: the session, or an UnauthorizedError. */
export async function requireActionSession(): Promise<Session> {
  const session = await getSession();
  if (!session) throw new UnauthorizedError();
  return session;
}

/** For route handlers: null when signed in, else the 401 to return. */
export async function requireRouteSession(): Promise<Response | null> {
  if (await getSession()) return null;
  return new Response("Not signed in.\n", {
    status: 401,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Sets a fresh session cookie. Server actions and route handlers only (cookies are read-only in pages). */
export async function startSession(secret: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, signSessionToken(secret), {
    ...SESSION_COOKIE_OPTIONS,
    secure: process.env.NODE_ENV === "production",
  });
}

/** Clears the session cookie on this browser. */
export async function endSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

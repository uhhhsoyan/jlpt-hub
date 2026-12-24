/**
 * The real gate for the app's login (proxy.ts is only the optimistic redirect). Every page
 * calls requireSession(), every server action requireActionSession(), every route handler
 * requireRouteSession(). Sessions are Better Auth's (lib/auth-instance.ts), stored in
 * Postgres; the path rules live in lib/auth-paths, the env in lib/auth-env.
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { readAuthEnv } from "./auth-env";
import { getAuth, type Auth } from "./auth-instance";
import { loginHref } from "./auth-paths";

export { getAuth };

export type Session = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;

/** Thrown by requireActionSession(): a server action cannot redirect its caller meaningfully. */
export class UnauthorizedError extends Error {
  constructor() {
    super("Not signed in. Reload the page and sign in again.");
    this.name = "UnauthorizedError";
  }
}

/**
 * The current session, or null when there is no cookie, it does not verify, it has expired
 * or been revoked, or the login env vars are unset (fail closed). Memoized per request.
 */
export const getSession = cache(async (): Promise<Session | null> => {
  if (!readAuthEnv().ok) return null;
  return getAuth().api.getSession({ headers: await headers() });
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

import { toNextJsHandler } from "better-auth/next-js";
import { readAuthEnv } from "@/lib/auth-env";
import { getAuth } from "@/lib/auth";

/**
 * Better Auth's endpoints (/api/auth/get-session, /api/auth/sign-in/email, ...). Public in
 * the proxy; each endpoint checks credentials itself. The instance is resolved per request so
 * the build needs no database, and an unconfigured deployment answers 503 instead of throwing.
 */
export const { GET, POST, PATCH, PUT, DELETE } = toNextJsHandler(async (request: Request) => {
  const env = readAuthEnv();
  if (!env.ok) {
    return new Response(`Sign-in is not configured: set ${env.missing.join(", ")}.\n`, {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return getAuth().handler(request);
});

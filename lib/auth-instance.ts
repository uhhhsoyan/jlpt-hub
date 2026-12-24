/**
 * The Better Auth instance: email + password, one user, sessions in Postgres (Drizzle on
 * Neon). No Next.js imports at the top level, so scripts/auth-create-user.mjs can build the
 * same instance outside Next; lib/auth.ts wraps it in the page/action/route gates.
 *
 * Two locks keep this a one-person app: sign-up is disabled (`disableSignUp`), and a
 * `user.create.before` hook refuses any email other than HUB_OWNER_EMAIL, even when sign-up
 * is switched on for the create-owner script.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "./db";
import * as authSchema from "./db/auth-schema";
import { OWNER_EMAIL_ENV, isOwnerEmail, readAuthEnv, type AuthEnv } from "./auth-env";

const DAY_S = 60 * 60 * 24;

/**
 * "app": the instance Next uses (sign-up off, `nextCookies()` so sign-in and sign-out in
 * server actions set cookies). "create-owner": the script's instance (sign-up on, no Next).
 */
export type AuthMode = "app" | "create-owner";

export function createAuth(env: AuthEnv, mode: AuthMode = "app") {
  return betterAuth({
    appName: "JLPT Hub",
    baseURL: env.baseURL,
    secret: env.secret,
    trustedOrigins: env.trustedOrigins,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: authSchema,
      usePlural: false,
      // neon-http has no transactions; this is the 1.7 default, spelled out so it stays off.
      transaction: false,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: mode !== "create-owner",
      // The create-owner script only creates the account; no session row for nobody.
      autoSignIn: false,
      minPasswordLength: 12,
    },
    session: {
      expiresIn: 30 * DAY_S,
      updateAge: DAY_S,
      // A signed copy of the session in a short-lived cookie: most page loads skip the DB.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!isOwnerEmail(user.email, env.ownerEmail)) {
              throw new APIError("FORBIDDEN", {
                message: `Sign-up is closed: only ${OWNER_EMAIL_ENV} can have an account.`,
              });
            }
            return { data: user };
          },
        },
      },
    },
    // Passkeys (@better-auth/passkey) go in plugins after the custom domain: a passkey binds to its rpID.
    // nextCookies() must stay last.
    plugins: mode === "app" ? [nextCookies()] : [],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let _auth: Auth | null = null;

/**
 * The app's instance, built on first use so `next build` needs neither the database nor the
 * auth env. Throws when the env is incomplete; callers check readAuthEnv() first to fail closed.
 */
export function getAuth(): Auth {
  if (!_auth) {
    const result = readAuthEnv();
    if (!result.ok) throw new Error(`Sign-in is not configured: set ${result.missing.join(", ")}.`);
    _auth = createAuth(result.env, "app");
  }
  return _auth;
}

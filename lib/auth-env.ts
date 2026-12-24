/**
 * The env the login needs, read and checked in one place. Pure (no Next.js, no Better Auth,
 * no path aliases) so it unit-tests under plain `node --test` and the create-user script can
 * share it.
 *
 * - BETTER_AUTH_SECRET: signs Better Auth's cookies and tokens. Rotating it signs every
 *   browser out.
 * - BETTER_AUTH_URL: the app's public origin (http://localhost:3000 locally).
 * - HUB_OWNER_EMAIL: the one account allowed to exist.
 * - AUTH_TRUSTED_ORIGINS (optional): more origins allowed to call the auth endpoints, comma
 *   separated (the vercel.app host next to a custom domain). BETTER_AUTH_URL is always trusted.
 */
export const SECRET_ENV = "BETTER_AUTH_SECRET";
export const URL_ENV = "BETTER_AUTH_URL";
export const OWNER_EMAIL_ENV = "HUB_OWNER_EMAIL";
export const TRUSTED_ORIGINS_ENV = "AUTH_TRUSTED_ORIGINS";

export interface AuthEnv {
  secret: string;
  baseURL: string;
  ownerEmail: string;
  trustedOrigins: string[];
}

export type AuthEnvResult = { ok: true; env: AuthEnv } | { ok: false; missing: string[] };

type Env = Readonly<Record<string, string | undefined>>;

/** Emails compare trimmed and case-insensitively (Better Auth stores them lowercased). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Whether `email` is the owner's. An unset owner matches nobody. */
export function isOwnerEmail(email: string | null | undefined, ownerEmail: string | null | undefined): boolean {
  if (!email || !ownerEmail) return false;
  const owner = normalizeEmail(ownerEmail);
  return owner !== "" && normalizeEmail(email) === owner;
}

/** A comma-separated origin list → trimmed, de-duplicated, empties and trailing slashes dropped. */
export function parseTrustedOrigins(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const origin = part.trim().replace(/\/+$/, "");
    if (origin && !out.includes(origin)) out.push(origin);
  }
  return out;
}

/**
 * The three required vars, or the names of the missing ones (blank counts as missing). With
 * any of them unset nobody can sign in (fail closed), and /login says which to set.
 */
export function readAuthEnv(env: Env = process.env): AuthEnvResult {
  const secret = (env[SECRET_ENV] ?? "").trim();
  const baseURL = (env[URL_ENV] ?? "").trim().replace(/\/+$/, "");
  const ownerEmail = normalizeEmail(env[OWNER_EMAIL_ENV] ?? "");
  const missing: string[] = [];
  if (!secret) missing.push(SECRET_ENV);
  if (!baseURL) missing.push(URL_ENV);
  if (!ownerEmail) missing.push(OWNER_EMAIL_ENV);
  if (missing.length) return { ok: false, missing };
  return { ok: true, env: { secret, baseURL, ownerEmail, trustedOrigins: parseTrustedOrigins(env[TRUSTED_ORIGINS_ENV]) } };
}

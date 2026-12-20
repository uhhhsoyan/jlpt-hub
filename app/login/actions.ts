"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isAPIError } from "better-auth/api";
import { readAuthEnv } from "@/lib/auth-env";
import { LOGIN_PATH, safeNextPath } from "@/lib/auth-paths";
import { getAuth } from "@/lib/auth";

export interface SignInState {
  error: string | null;
  /** The email as typed, so a wrong password doesn't clear it. */
  email: string;
}

/**
 * The login form's action (useActionState): right email and password → Better Auth sets its
 * session cookie (through nextCookies()), then back to `next`.
 */
export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const env = readAuthEnv();
  if (!env.ok) return { error: `Sign-in is not configured: set ${env.missing.join(", ")}.`, email };
  if (!email || !password) return { error: "Wrong email or password.", email };
  try {
    await getAuth().api.signInEmail({ body: { email, password }, headers: await headers() });
  } catch (error) {
    // 401 for a wrong email or password; 400 for a malformed email or a password over the max.
    if (isAPIError(error) && (error.status === "UNAUTHORIZED" || error.status === "BAD_REQUEST")) {
      return { error: "Wrong email or password.", email };
    }
    throw error;
  }
  redirect(safeNextPath(String(formData.get("next") ?? "")));
}

/** The sidebar's "Sign out": revokes this session in the database and clears its cookies. */
export async function signOut(): Promise<void> {
  if (readAuthEnv().ok) {
    await getAuth().api.signOut({ headers: await headers() });
  }
  redirect(LOGIN_PATH);
}

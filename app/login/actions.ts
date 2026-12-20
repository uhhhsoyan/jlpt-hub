"use server";

import { redirect } from "next/navigation";
import { LOGIN_PATH, passwordMatches, readAuthConfig, safeNextPath } from "@/lib/auth-core";
import { endSession, startSession } from "@/lib/auth";

export interface SignInState {
  error: string | null;
}

/** The login form's action (useActionState): right password → cookie, then back to `next`. */
export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const auth = readAuthConfig();
  if (!auth.ok) return { error: `Sign-in is not configured: set ${auth.missing.join(" and ")}.` };
  const password = String(formData.get("password") ?? "");
  if (!passwordMatches(password, auth.config.password, auth.config.secret)) return { error: "Wrong password." };
  await startSession(auth.config.secret);
  redirect(safeNextPath(String(formData.get("next") ?? "")));
}

/** The sidebar's "Sign out". Clears this browser's cookie; other signed-in browsers stay in. */
export async function signOut(): Promise<void> {
  await endSession();
  redirect(LOGIN_PATH);
}

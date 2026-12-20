import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readAuthEnv } from "@/lib/auth-env";
import { safeNextPath } from "@/lib/auth-paths";
import { getSession } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · JLPT Hub" };

// Reads the session per request; never prerendered.
export const dynamic = "force-dynamic";

/** The one public page. The shell renders it without the sidebar (app/_shell/app-shell.tsx). */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next: raw } = await searchParams;
  const next = safeNextPath(typeof raw === "string" ? raw : undefined);
  if (await getSession()) redirect(next);

  const auth = readAuthEnv();
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-5 py-10 font-sans">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-bold tracking-tight">JLPT Hub</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Sign in to continue.</p>
      </header>
      {auth.ok ? (
        <LoginForm next={next} />
      ) : (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          Sign-in is not configured: set {auth.missing.map((name, i) => (
            <span key={name}>
              {i > 0 && (i === auth.missing.length - 1 ? " and " : ", ")}
              <code className="font-mono">{name}</code>
            </span>
          ))}{" "}
          (<code className="font-mono">npm run env:set -- NAME</code>, then <code className="font-mono">npm run env:pull</code>) and restart
          the server. Until then nobody can sign in.
        </p>
      )}
    </div>
  );
}

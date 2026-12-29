import type { Metadata } from "next";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { ComposeForm } from "../compose-form";

export const dynamic = "force-dynamic";
// "Get feedback" runs the review from this page; it can take a minute or two (effort "high").
export const maxDuration = 300;

export const metadata: Metadata = { title: "New journal entry · JLPT Hub" };

export default async function NewJournalEntryPage() {
  await requireSession("/journal/new");
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-8 font-sans">
      <header className="flex flex-col gap-2">
        <Link href="/journal" className="self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          ← Journal
        </Link>
        <h1 className="text-xl font-bold tracking-tight">New entry</h1>
        <div role="tablist" aria-label="How you wrote it" className="flex gap-2 text-sm">
          <span role="tab" aria-selected="true" className="rounded-full bg-indigo-600 px-3 py-1 font-semibold text-white">
            Type
          </span>
          <span
            role="tab"
            aria-selected="false"
            aria-disabled="true"
            title="Photos of handwritten pages are coming soon"
            className="cursor-not-allowed rounded-full border border-dashed border-neutral-300 px-3 py-1 text-neutral-400 dark:border-neutral-700"
          >
            Photo <span className="text-xs">· soon</span>
          </span>
        </div>
      </header>
      <ComposeForm entryId={null} />
    </div>
  );
}

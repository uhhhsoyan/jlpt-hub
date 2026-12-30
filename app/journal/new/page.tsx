import type { Metadata } from "next";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { blobEnabled } from "@/lib/storage";
import { ComposeForm } from "../compose-form";
import { PhotoComposeForm } from "../photo-compose-form";

export const dynamic = "force-dynamic";
// "Get feedback" runs the review from this page, "Transcribe" the transcription; either can
// take a minute or two.
export const maxDuration = 300;

export const metadata: Metadata = { title: "New journal entry · JLPT Hub" };

const TAB = "rounded-full px-3 py-1";
const TAB_ON = `${TAB} bg-indigo-600 font-semibold text-white`;
const TAB_OFF = `${TAB} border border-neutral-300 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800`;

export default async function NewJournalEntryPage({ searchParams }: { searchParams: Promise<{ mode?: string | string[] }> }) {
  const { mode } = await searchParams;
  const photo = mode === "photo";
  await requireSession(photo ? "/journal/new?mode=photo" : "/journal/new");
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-8 font-sans">
      <header className="flex flex-col gap-2">
        <Link href="/journal" className="self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          ← Journal
        </Link>
        <h1 className="text-xl font-bold tracking-tight">New entry</h1>
        <nav aria-label="How you wrote it" className="flex gap-2 text-sm">
          <Link href="/journal/new" aria-current={photo ? undefined : "page"} className={photo ? TAB_OFF : TAB_ON}>
            Type
          </Link>
          <Link href="/journal/new?mode=photo" aria-current={photo ? "page" : undefined} className={photo ? TAB_ON : TAB_OFF}>
            Photo
          </Link>
        </nav>
      </header>
      {photo ? <PhotoComposeForm blobEnabled={blobEnabled()} /> : <ComposeForm entryId={null} />}
    </div>
  );
}

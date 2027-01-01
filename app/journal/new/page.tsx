import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { todayEntryDate } from "@/lib/journal-core";
import { blobEnabled } from "@/lib/storage";
import { DateHeader } from "../_page/date-header";
import { ChevronLeft } from "../_page/glyphs";
import { PhotoComposeForm } from "../_page/photo-compose-form";

export const dynamic = "force-dynamic";
// "Transcribe" uploads the photos and runs the transcription from this page: up to a minute or two.
export const maxDuration = 300;

export const metadata: Metadata = { title: "Photo of a journal page · JLPT Hub" };

/**
 * Typing starts on /journal itself now (today's page), so /journal/new only keeps the photo
 * path: `?mode=photo` (the camera glyph on today's page) makes a handwritten entry.
 */
export default async function NewJournalEntryPage({ searchParams }: { searchParams: Promise<{ mode?: string | string[] }> }) {
  const { mode } = await searchParams;
  if (mode !== "photo") redirect("/journal");
  await requireSession("/journal/new?mode=photo");
  return (
    <div className="@container/page j-paper j-grid min-h-[calc(100dvh-var(--app-topbar-h))]">
      <div className="mx-auto flex w-full max-w-[680px] flex-col gap-5 px-6 pb-16 @min-[46rem]/page:pt-6">
        <Link href="/journal" className="-ml-2 flex h-11 items-center gap-1.5 self-start px-2 text-[13px] text-ink-soft hover:text-ink">
          <ChevronLeft size={18} />
          <span lang="ja">今日のページ</span>
        </Link>
        <DateHeader entryDate={todayEntryDate()} />
        <p className="j-mincho text-[14px] leading-[1.7] text-ink-soft">
          <span lang="ja">手書きのページ</span> · photos of a page you wrote by hand. They are read exactly as written, then you check the reading before the tutor sees it.
        </p>
        <PhotoComposeForm blobEnabled={blobEnabled()} />
      </div>
    </div>
  );
}

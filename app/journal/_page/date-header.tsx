import Link from "next/link";
import { pageDate } from "@/lib/journal-core";
import type { Ref } from "react";
import { CalendarGlyph, CameraGlyph, ChatGlyph, ChevronLeft, PenGlyph } from "./glyphs";

const ICON_LINK = "flex size-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-paper-2 focus-visible:outline-2 focus-visible:outline-ai-ink";

/**
 * The strip above the date. Phone (no rail): "Journal" and the archive + photo glyphs while
 * writing today, or a way back to the archive on any other page. With the rail showing, only
 * the glyphs that the rail does not already offer stay. `tutor` adds the 先生 toggle for the
 * tutor beside the page (phase C).
 */
export function PageTopRow({
  mode,
  isToday,
  counts,
  tutor,
  tutorButtonRef,
}: {
  mode: "writing" | "reading";
  isToday: boolean;
  counts?: string | null;
  tutor?: { open: boolean; onToggle: () => void };
  tutorButtonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <div className="flex h-11 items-center justify-between pt-1">
      {mode === "writing" && isToday ? (
        <span className="text-[12px] tracking-[.14em] text-ink-soft uppercase @min-[56rem]/journal:invisible">Journal</span>
      ) : (
        <Link href="/journal/archive" className="-ml-2 flex h-11 items-center gap-1.5 px-2 text-[13px] text-ink-soft hover:text-ink @min-[56rem]/journal:invisible">
          <ChevronLeft size={18} />
          <span>日記</span>
        </Link>
      )}
      {counts && <span className="j-mincho text-[12px] tracking-[.08em] text-shu-small @min-[46rem]/page:hidden">{counts}</span>}
      <div className="flex items-center gap-1.5">
        <Link href="/journal/archive" aria-label="Open the archive" title="Archive" className={`${ICON_LINK} @min-[56rem]/journal:hidden`}>
          <CalendarGlyph />
        </Link>
        {!isToday && (
          <Link href="/journal" aria-label="Today's page" title="Today's page" className={ICON_LINK}>
            <PenGlyph size={20} />
          </Link>
        )}
        {mode === "writing" && isToday && (
          <Link href="/journal/new?mode=photo" aria-label="Add a photo of a handwritten page" title="Photo of a handwritten page" className={ICON_LINK}>
            <CameraGlyph />
          </Link>
        )}
        {tutor && (
          <button
            ref={tutorButtonRef}
            type="button"
            onClick={tutor.onToggle}
            aria-expanded={tutor.open}
            title={tutor.open ? "Close the tutor" : "Ask the tutor about this entry"}
            className={`flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-ai-ink ${
              tutor.open ? "bg-ai-ink/12 text-ai-ink" : "text-ink hover:bg-paper-2"
            }`}
          >
            <ChatGlyph size={18} />
            <span lang="ja" className="j-mincho">
              先生
            </span>
            <span className="sr-only"> · the tutor</span>
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The Hobonichi date header (docs/plans/11-journal-v2.md, "The page"): 12月31日 large in Klee
 * One with the weekday beside it, 2026年 · 師走 · Dec 31 in mincho beneath, and a hairline that
 * draws itself while the tutor is reading.
 */
export function DateHeader({ entryDate, compact = false, reading = false, counts }: { entryDate: string; compact?: boolean; reading?: boolean; counts?: string | null }) {
  const d = pageDate(entryDate);
  return (
    <header className="pt-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className={`j-klee leading-[1.1] font-semibold text-ink ${compact ? "text-[32px] @min-[46rem]/page:text-[40px]" : "text-[40px]"}`}>
          <time dateTime={entryDate}>{d.monthDay}</time>
        </h1>
        <span className={`j-klee text-ink-soft ${compact ? "text-[15px] @min-[46rem]/page:text-[16px]" : "text-[16px]"}`}>{d.weekday}</span>
        {counts && <span className="j-mincho ml-auto hidden text-[12px] tracking-[.08em] text-shu-small @min-[46rem]/page:inline">{counts}</span>}
      </div>
      <p className="j-mincho mt-1 flex gap-2.5 text-[12px] tracking-[.08em] text-ink-soft">
        <span>{d.year}</span>
        <span aria-hidden="true">·</span>
        <span>{d.traditional}</span>
        <span aria-hidden="true">·</span>
        <span>{d.english}</span>
      </p>
      <div className={`j-hairline mt-3 ${reading ? "j-reading-line" : ""}`} />
    </header>
  );
}

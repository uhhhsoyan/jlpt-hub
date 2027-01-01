import { listThreads } from "@/lib/chat";
import { adjacentEntries, resurface, type JournalEntryPage } from "@/lib/journal";
import { daysAgoLabel, pageDate, transcriptSegments } from "@/lib/journal-core";
import { entryCardCounts, type EntryCardCounts } from "@/lib/output-cards";
import type { ThreadSummary } from "@/lib/types";
import { DateHeader, PageTopRow } from "./date-header";
import { EntryFooter } from "./entry-footer";
import { EntryKeys } from "./entry-keys";
import { HandwrittenDraft } from "./handwritten-draft";
import { ReadingPage } from "./reading-page";
import { TranscriptReview } from "./transcript-review";
import { readingView, resurfaceView, type ResurfaceView } from "./view";
import { WritingPage } from "./writing-page";

/** Cards already made from the entry; a missing output_cards table (or any read error) just hides the marks. */
async function loadCardCounts(entryId: string): Promise<EntryCardCounts | undefined> {
  try {
    return await entryCardCounts(entryId);
  } catch {
    return undefined;
  }
}

/** The entry's tutor threads, newest first; a missing chat table (or any read error) just starts empty. */
async function loadThreads(entryId: string): Promise<ThreadSummary[]> {
  try {
    return await listThreads({ contextKind: "journal_entry", contextId: entryId });
  } catch {
    return [];
  }
}

/** The foot line for today's page; a read error only hides it. */
export async function loadResurfaced(today: string): Promise<ResurfaceView | null> {
  try {
    return resurfaceView(await resurface(today), daysAgoLabel, (d) => pageDate(d).monthDay);
  } catch {
    return null;
  }
}

/**
 * One journal page, in whichever mode its status calls for (docs/plans/11-journal-v2.md): a
 * typed draft is the writing page; a handwritten one shows its photos (or the transcription
 * review); from `hints` on it is the reading page with marks. `page` null is today's blank page.
 */
export async function EntryView({ page, today }: { page: JournalEntryPage | null; today: string }) {
  if (!page) {
    return <WritingPage key="writing" id={null} entryDate={today} isToday initialText="" initialIntent="" resurfaced={await loadResurfaced(today)} />;
  }
  const { entry } = page;
  const isToday = entry.entryDate === today;
  const adjacent = await adjacentEntries(entry).catch(() => ({ newer: null, older: null }));
  const keys = <EntryKeys newer={adjacent.newer} older={adjacent.older} />;

  if (entry.status === "draft" && entry.medium === "typed") {
    return (
      <>
        {keys}
        <WritingPage
          key="writing"
          id={entry.id}
          entryDate={entry.entryDate}
          isToday={isToday}
          initialText={entry.originalText}
          initialIntent={entry.intent ?? ""}
          resurfaced={isToday ? await loadResurfaced(today) : null}
          threads={await loadThreads(entry.id)}
        />
      </>
    );
  }

  if (entry.status === "draft" || entry.status === "transcript_review") {
    const raw = entry.transcriptRaw ?? "";
    const flags = entry.transcriptFlags ?? [];
    return (
      <article className={`mx-auto w-full px-6 pb-16 @min-[46rem]/page:pt-6 ${entry.status === "transcript_review" ? "max-w-[960px]" : "max-w-[680px] @min-[46rem]/page:px-0"}`}>
        {keys}
        <PageTopRow mode="reading" isToday={isToday} />
        <DateHeader entryDate={entry.entryDate} compact />
        {entry.status === "draft" ? (
          <HandwrittenDraft id={entry.id} imagePaths={entry.imagePaths} intent={entry.intent} />
        ) : (
          <TranscriptReview
            id={entry.id}
            imagePaths={entry.imagePaths}
            segments={transcriptSegments(raw, flags)}
            flags={flags}
            rawText={raw}
            initialText={entry.originalText || raw}
            initialIntent={entry.intent ?? ""}
          />
        )}
        <EntryFooter id={entry.id} status={entry.status} closedAt={null} />
      </article>
    );
  }

  const [cards, threads] = await Promise.all([loadCardCounts(entry.id), loadThreads(entry.id)]);
  return (
    <>
      {keys}
      <ReadingPage key={entry.id} view={readingView(page)} isToday={isToday} cards={cards} threads={threads} />
    </>
  );
}

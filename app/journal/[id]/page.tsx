import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { getEntry, type JournalEntryWithCorrections } from "@/lib/journal";
import { entryCardCounts, type EntryCardCounts } from "@/lib/output-cards";
import { categoryLabel, countCorrections, isQueueable, segmentText, toHint, transcriptSegments } from "@/lib/journal-core";
import { dayParts } from "@/lib/study-feed";
import type { QuestionTag } from "@/lib/types";
import { errChain, firstLine } from "@/app/workshop/db-error";
import { ComposeForm } from "../compose-form";
import { JournalStatusBadge } from "../ui";
import { DeleteEntry } from "./delete-entry";
import { EntryPhotos } from "./entry-photos";
import { HandwrittenDraft } from "./handwritten-draft";
import { HintsView, type HintItem } from "./hints-view";
import { RevealedView, type RevealedCorrection } from "./revealed-view";
import { TranscriptReview } from "./transcript-review";

export const dynamic = "force-dynamic";
// The transcribe, review and recheck actions run from this page and take up to a minute or two.
export const maxDuration = 300;

export const metadata: Metadata = { title: "Journal entry · JLPT Hub" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DbState = { status: "ok"; found: JournalEntryWithCorrections } | { status: "not_found" } | { status: "error"; detail: string };

async function load(id: string): Promise<DbState> {
  if (!UUID.test(id)) return { status: "not_found" };
  try {
    const found = await getEntry(id);
    return found ? { status: "ok", found } : { status: "not_found" };
  } catch (e) {
    const s = errChain(e);
    if (/relation .* does not exist|42P01|undefined_table/i.test(s)) {
      return { status: "error", detail: "The journal tables don't exist yet — run `npm run db:push`." };
    }
    return { status: "error", detail: firstLine(s) };
  }
}

/** Cards already made from the entry; a missing output_cards table (or any read error) just hides the marks. */
async function loadCardCounts(entryId: string): Promise<EntryCardCounts | undefined> {
  try {
    return await entryCardCounts(entryId);
  } catch {
    return undefined;
  }
}

const chips = (tags: QuestionTag[]) => tags.map((t) => ({ text: t.text, linked: !!t.itemId }));

export default async function JournalEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/journal/${id}`);
  const db = await load(id);
  if (db.status === "not_found") notFound();
  if (db.status === "error") {
    return (
      <Shell>
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">Couldn&apos;t read the entry: {db.detail}</p>
      </Shell>
    );
  }

  const { entry, corrections } = db.found;
  const { weekday, date } = dayParts(entry.entryDate);

  const handwritten = entry.medium === "handwritten";
  let body: React.ReactNode;
  if (entry.status === "draft" && handwritten) {
    body = <HandwrittenDraft id={entry.id} imagePaths={entry.imagePaths} intent={entry.intent} />;
  } else if (entry.status === "draft") {
    body = <ComposeForm entryId={entry.id} initialText={entry.originalText} initialIntent={entry.intent ?? ""} />;
  } else if (entry.status === "transcript_review") {
    const raw = entry.transcriptRaw ?? "";
    const flags = entry.transcriptFlags ?? [];
    body = (
      <TranscriptReview
        id={entry.id}
        imagePaths={entry.imagePaths}
        segments={transcriptSegments(raw, flags)}
        flags={flags}
        rawText={raw}
        initialText={entry.originalText || raw}
        initialIntent={entry.intent ?? ""}
      />
    );
  } else if (entry.status === "hints") {
    // Hints only: the client gets quote, offsets, severity, category and hint, never a fix or an explanation.
    const hints = corrections.map(toHint);
    const items: HintItem[] = hints.map((h) => ({ id: h.id, quote: h.quote, severity: h.severity, categoryLabel: categoryLabel(h.category), hint: h.hint }));
    body = (
      <HintsView
        id={entry.id}
        segments={segmentText(entry.originalText, hints).map((s) => ({ text: s.text, ids: s.ids, severity: s.severity }))}
        hints={items}
        revisionStart={entry.revisedText ?? entry.originalText}
        intent={entry.intent}
        dropped={entry.droppedCorrections}
      />
    );
  } else if (entry.status === "revealed" || entry.status === "closed") {
    const shown = corrections.filter((c) => c.outcome !== "dismissed");
    const counts = countCorrections(corrections);
    const list: RevealedCorrection[] = corrections.map((c) => ({
      id: c.id,
      position: c.position,
      quote: c.quote,
      fix: c.fix,
      fixReading: c.fixReading,
      severity: c.severity,
      categoryLabel: categoryLabel(c.category),
      hint: c.hint,
      explanation: c.explanation,
      tags: chips(c.tags),
      outcome: c.outcome,
      queueable: isQueueable(c),
    }));
    body = (
      <RevealedView
        id={entry.id}
        readOnly={entry.status === "closed"}
        segments={segmentText(entry.originalText, shown).map((s) => ({ text: s.text, ids: s.ids, severity: s.severity }))}
        corrections={list}
        counts={{ total: counts.total, selfFixed: counts.selfFixed, revealed: counts.revealed, dismissed: counts.dismissed }}
        dropped={entry.droppedCorrections}
        intent={entry.intent}
        revisedText={entry.revisedText}
        revisionNotes={entry.revisionNotes}
        natural={entry.naturalText ? { text: entry.naturalText, reading: entry.naturalReading, gloss: entry.gloss, notes: entry.naturalNotes } : null}
        usedWell={entry.usedWell.map((u) => ({ quote: u.quote, note: u.note, tags: chips(u.tags) }))}
        cards={await loadCardCounts(entry.id)}
      />
    );
  }
  // The page photo stays with the entry after the transcription is confirmed: a strip to tap open.
  const photoStrip = handwritten && entry.imagePaths.length > 0 && (entry.status === "hints" || entry.status === "revealed" || entry.status === "closed");

  return (
    <Shell wide={entry.status === "transcript_review"}>
      <header className="flex flex-col gap-2">
        <Link href="/journal" className="self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          ← Journal
        </Link>
        <div className="flex items-start justify-between gap-3">
          <h1 className="flex flex-wrap items-baseline gap-x-2 text-xl font-bold tracking-tight">
            <span>{weekday}</span>
            <span className="font-semibold text-neutral-500 dark:text-neutral-400">{date}</span>
          </h1>
          <JournalStatusBadge status={entry.status} />
        </div>
        {entry.status === "closed" && entry.closedAt && (
          <p className="text-xs text-neutral-400">Closed {entry.closedAt.toISOString().slice(0, 10)}.</p>
        )}
      </header>
      {photoStrip && (
        <section aria-label="Your page" className="flex flex-col gap-1.5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Your page</h2>
          <EntryPhotos paths={entry.imagePaths} variant="strip" />
        </section>
      )}
      {body}
      <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <DeleteEntry id={entry.id} />
      </div>
    </Shell>
  );
}

/** `wide`: transcription review puts the photos beside the text from tablet width up. */
function Shell({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return <div className={`mx-auto flex w-full ${wide ? "max-w-5xl" : "max-w-2xl"} flex-col gap-6 px-5 py-8 font-sans`}>{children}</div>;
}

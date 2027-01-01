import type { JournalEntryPage, Resurfaced } from "@/lib/journal";
import {
  markSegments,
  orderMarginNotes,
  pageCounts,
  toMarginCorrection,
  toMarginPraise,
  toMarginSelfNote,
  toMarginTutorNote,
  type MarginNote,
  type MarginResolvable,
  type MarkSegment,
  type MarkSpan,
} from "@/lib/journal-core";
import type { JournalMedium, JournalStatus, RevisionNote } from "@/lib/types";

/**
 * What the reading page is given (docs/plans/11-journal-v2.md, "Reading mode"). Built on the
 * server from the entry's rows; an open correction reaches the client as its hint only
 * (toMarginCorrection), so no fix is in the page before he asks for it.
 */
export interface ReadingView {
  id: string;
  entryDate: string;
  medium: JournalMedium;
  status: Extract<JournalStatus, "hints" | "revealed" | "closed">;
  text: string;
  intent: string | null;
  overall: string | null;
  segments: MarkSegment[];
  /** Every open note in reading order: corrections, praise, his own notes and questions, the tutor's saved answers. */
  notes: MarginNote[];
  /** Resolved notes, questions and tutor notes: out of the text and the margin, listed under "Resolved". */
  resolved: MarginResolvable[];
  counts: { shu: number; hanamaru: number; fixed: number };
  natural: { text: string; reading: string | null; gloss: string | null; notes: string | null } | null;
  revisionNotes: RevisionNote[];
  dropped: number;
  imagePaths: string[];
  closedAt: string | null;
}

export function readingView(page: JournalEntryPage): ReadingView {
  const { entry, corrections, notes: rows } = page;
  const text = entry.originalText;
  const corrections2 = corrections.map(toMarginCorrection);
  const praiseRows = rows.filter((n) => n.kind === "praise");
  // An entry reviewed before v2 has only the used_well jsonb: shown the same way, anchored at the quote's first occurrence.
  const praise =
    praiseRows.length > 0
      ? praiseRows.map((n) => toMarginPraise(text, n))
      : entry.usedWell.map((u, i) =>
          toMarginPraise(text, { id: `legacy-${i}`, quote: u.quote, prefix: "", suffix: "", start: null, end: null, body: u.note, tags: u.tags }),
        );
  const selfRows = rows.filter((n): n is typeof n & { kind: "note" | "question" } => n.kind === "note" || n.kind === "question");
  const self: MarginResolvable[] = [
    ...selfRows.map((n) => toMarginSelfNote(text, n)),
    ...rows.filter((n) => n.kind === "tutor").map((n) => toMarginTutorNote(text, n)),
  ];
  const notes = orderMarginNotes([...corrections2, ...praise, ...self.filter((n) => !n.resolved)]);
  // Dismissed corrections keep their margin entry (collapsed, with an undo) but lose the mark in the text.
  const spans: MarkSpan[] = [
    ...corrections2.filter((c) => c.outcome !== "dismissed").map((c) => ({ id: c.id, start: c.start, end: c.end, mark: c.severity })),
    ...praise.filter((p) => p.start !== null && p.end !== null).map((p) => ({ id: p.id, start: p.start as number, end: p.end as number, mark: "praise" as const })),
    ...self
      .filter((n) => !n.resolved && n.start !== null && n.end !== null)
      .map((n) => ({ id: n.id, start: n.start as number, end: n.end as number, mark: "note" as const })),
  ];
  return {
    id: entry.id,
    entryDate: entry.entryDate,
    medium: entry.medium,
    status: entry.status as ReadingView["status"],
    text,
    intent: entry.intent,
    overall: entry.overall,
    segments: markSegments(text, spans),
    notes,
    resolved: orderMarginNotes(self.filter((n) => n.resolved)) as MarginResolvable[],
    counts: pageCounts(corrections, praise.length),
    // The natural version holds every fix, so it stays on the server until the whole entry is revealed.
    natural:
      entry.status !== "hints" && entry.naturalText
        ? { text: entry.naturalText, reading: entry.naturalReading, gloss: entry.gloss, notes: entry.naturalNotes }
        : null,
    revisionNotes: entry.revisionNotes,
    dropped: entry.droppedCorrections,
    imagePaths: entry.medium === "handwritten" ? entry.imagePaths : [],
    closedAt: entry.closedAt ? entry.closedAt.toISOString().slice(0, 10) : null,
  };
}

/** The foot line as the writing page gets it. */
export interface ResurfaceView {
  id: string;
  label: string;
  monthDay: string;
  sentence: string;
}

export function resurfaceView(r: Resurfaced | null, label: (n: number) => string, monthDay: (d: string) => string): ResurfaceView | null {
  return r ? { id: r.id, label: label(r.daysAgo), monthDay: monthDay(r.entryDate), sentence: r.sentence } : null;
}

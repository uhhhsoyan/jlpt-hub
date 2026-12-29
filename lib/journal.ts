import { and, asc, desc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  journalCorrections,
  journalEntries,
  type JournalCorrectionRow,
  type JournalEntryRow,
} from "@/lib/db/schema";
import {
  countCorrections,
  entryDateFor,
  firstLine,
  isOnFeed,
  journalStats,
  type Anchored,
  type CorrectionCounts,
  type JournalStats,
} from "@/lib/journal-core";
import { deleteStoredFiles } from "@/lib/storage";
import type {
  CorrectionOutcome,
  JournalMedium,
  JournalStatus,
  JournalUsedWell,
  QuestionTag,
  ReviewCorrection,
  RevisionNote,
} from "@/lib/types";

/**
 * The journal's DB access (docs/plans/10-journal.md). Rules live in lib/journal-core.ts, model
 * calls in lib/journal-feedback.ts; app/journal/actions.ts strings them together. The client
 * is neon-http, which has no interactive transactions, so every multi-statement write goes
 * through db.batch (one non-interactive transaction).
 */

export interface DraftInput {
  text: string;
  intent: string | null;
}

/** A new typed draft dated the learner's day. Returns its id. */
export async function createDraft(input: DraftInput, now: Date = new Date()): Promise<string> {
  const [row] = await getDb()
    .insert(journalEntries)
    .values({
      entryDate: entryDateFor(now),
      medium: "typed",
      status: "draft",
      originalText: input.text,
      intent: input.intent,
      takenAt: now,
    })
    .returning({ id: journalEntries.id });
  return row.id;
}

/** Saves a draft's text and intent. False when the entry is gone or no longer a draft. */
export async function saveDraft(id: string, input: DraftInput): Promise<boolean> {
  const rows = await getDb()
    .update(journalEntries)
    .set({ originalText: input.text, intent: input.intent, updatedAt: new Date() })
    .where(and(eq(journalEntries.id, id), eq(journalEntries.status, "draft")))
    .returning({ id: journalEntries.id });
  return rows.length > 0;
}

/** Stores his revision before the recheck runs, so a failed call never loses it. Hints status only. */
export async function saveRevision(id: string, revisedText: string): Promise<boolean> {
  const rows = await getDb()
    .update(journalEntries)
    .set({ revisedText, updatedAt: new Date() })
    .where(and(eq(journalEntries.id, id), eq(journalEntries.status, "hints")))
    .returning({ id: journalEntries.id });
  return rows.length > 0;
}

export interface JournalEntryWithCorrections {
  entry: JournalEntryRow;
  corrections: JournalCorrectionRow[];
}

export async function getEntry(id: string): Promise<JournalEntryWithCorrections | null> {
  const db = getDb();
  const [[entry], corrections] = await Promise.all([
    db.select().from(journalEntries).where(eq(journalEntries.id, id)),
    db.select().from(journalCorrections).where(eq(journalCorrections.entryId, id)).orderBy(asc(journalCorrections.position)),
  ]);
  return entry ? { entry, corrections } : null;
}

export async function getEntryRow(id: string): Promise<JournalEntryRow | null> {
  const [entry] = await getDb().select().from(journalEntries).where(eq(journalEntries.id, id));
  return entry ?? null;
}

export async function getCorrection(id: string): Promise<JournalCorrectionRow | null> {
  const [row] = await getDb().select().from(journalCorrections).where(eq(journalCorrections.id, id));
  return row ?? null;
}

// ---- Lists ---------------------------------------------------------------------------------------

export interface JournalListEntry {
  id: string;
  entryDate: string;
  medium: JournalMedium;
  status: JournalStatus;
  firstLine: string;
  counts: CorrectionCounts;
  createdAt: Date;
}

/** Every entry, newest first, with its correction counts (dismissed left out by countCorrections). */
async function loadListEntries(where?: ReturnType<typeof and>): Promise<JournalListEntry[]> {
  const db = getDb();
  const entries = await db
    .select({
      id: journalEntries.id,
      entryDate: journalEntries.entryDate,
      medium: journalEntries.medium,
      status: journalEntries.status,
      originalText: journalEntries.originalText,
      createdAt: journalEntries.createdAt,
    })
    .from(journalEntries)
    .where(where)
    .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt));
  if (entries.length === 0) return [];
  const corrections = await db
    .select({ entryId: journalCorrections.entryId, outcome: journalCorrections.outcome, severity: journalCorrections.severity })
    .from(journalCorrections)
    .where(inArray(journalCorrections.entryId, entries.map((e) => e.id)));
  const byEntry = new Map<string, { outcome: CorrectionOutcome; severity: JournalCorrectionRow["severity"] }[]>();
  for (const c of corrections) {
    const list = byEntry.get(c.entryId);
    if (list) list.push(c);
    else byEntry.set(c.entryId, [c]);
  }
  return entries.map((e) => ({
    id: e.id,
    entryDate: e.entryDate,
    medium: e.medium,
    status: e.status,
    firstLine: firstLine(e.originalText),
    counts: countCorrections(byEntry.get(e.id) ?? []),
    createdAt: e.createdAt,
  }));
}

/** /journal: every entry newest first, plus the header strip. Group with groupByMonth. */
export async function listJournal(now: Date = new Date()): Promise<{ entries: JournalListEntry[]; stats: JournalStats; today: string }> {
  const entries = await loadListEntries();
  const today = entryDateFor(now);
  return { entries, stats: journalStats(entries, today), today };
}

/** Home feed rows: entries past draft dated within [from, to] (YYYY-MM-DD, inclusive). */
export async function listJournalFeedRows(from: string, to: string): Promise<JournalListEntry[]> {
  const rows = await loadListEntries(
    and(gte(journalEntries.entryDate, from), lte(journalEntries.entryDate, to), ne(journalEntries.status, "draft")),
  );
  return rows.filter((r) => isOnFeed(r.status));
}

// ---- Review and recheck --------------------------------------------------------------------------

export interface StoredReview {
  corrections: (Anchored<ReviewCorrection> & { tags: QuestionTag[] })[];
  dropped: number;
  naturalText: string;
  naturalReading: string;
  gloss: string;
  naturalNotes: string;
  usedWell: JournalUsedWell[];
  model: string;
  promptVersion: string;
}

/**
 * Stores a review in one transaction: clears any earlier corrections, inserts the new ones and
 * moves the entry to `hints`, freezing `originalText` (the exact text the review anchored in).
 */
export async function storeReview(id: string, originalText: string, review: StoredReview): Promise<void> {
  const db = getDb();
  const now = new Date();
  const clear = db.delete(journalCorrections).where(eq(journalCorrections.entryId, id));
  const update = db
    .update(journalEntries)
    .set({
      status: "hints",
      originalText,
      naturalText: review.naturalText,
      naturalReading: review.naturalReading || null,
      gloss: review.gloss || null,
      naturalNotes: review.naturalNotes || null,
      usedWell: review.usedWell,
      droppedCorrections: review.dropped,
      revisedText: null,
      revisionNotes: [],
      model: review.model,
      promptVersion: review.promptVersion,
      updatedAt: now,
    })
    .where(eq(journalEntries.id, id));
  if (review.corrections.length === 0) {
    await db.batch([clear, update]);
    return;
  }
  const insert = db.insert(journalCorrections).values(
    review.corrections.map((c) => ({
      entryId: id,
      position: c.position,
      quote: c.quote,
      occurrence: c.occurrence,
      start: c.start,
      end: c.end,
      fix: c.fix,
      fixReading: c.fixReading || null,
      severity: c.severity,
      category: c.category,
      hint: c.hint,
      explanation: c.explanation,
      tags: c.tags,
      source: "ai" as const,
      outcome: "open" as const,
    })),
  );
  await db.batch([clear, insert, update]);
}

/**
 * Ends the self-correction round: each open correction gets its outcome, the revision and its
 * notes are stored, and the entry moves to `revealed`, in one transaction.
 */
export async function applyRecheck(
  id: string,
  revisedText: string,
  outcomes: Map<string, "self-fixed" | "revealed">,
  revisionNotes: RevisionNote[],
): Promise<void> {
  const db = getDb();
  const now = new Date();
  const fixedIds = [...outcomes].filter(([, o]) => o === "self-fixed").map(([cid]) => cid);
  const revealRest = db
    .update(journalCorrections)
    .set({ outcome: "revealed", updatedAt: now })
    .where(and(eq(journalCorrections.entryId, id), eq(journalCorrections.outcome, "open")));
  const update = db
    .update(journalEntries)
    .set({ status: "revealed", revisedText, revisionNotes, updatedAt: now })
    .where(eq(journalEntries.id, id));
  if (fixedIds.length === 0) {
    await db.batch([revealRest, update]);
    return;
  }
  const markFixed = db
    .update(journalCorrections)
    .set({ outcome: "self-fixed", updatedAt: now })
    .where(and(eq(journalCorrections.entryId, id), eq(journalCorrections.outcome, "open"), inArray(journalCorrections.id, fixedIds)));
  // Order matters: the fixed ones first, then every correction still open becomes revealed.
  await db.batch([markFixed, revealRest, update]);
}

/** "Just show me": every open correction revealed, no model call. */
export async function revealAll(id: string): Promise<void> {
  const db = getDb();
  const now = new Date();
  await db.batch([
    db
      .update(journalCorrections)
      .set({ outcome: "revealed", updatedAt: now })
      .where(and(eq(journalCorrections.entryId, id), eq(journalCorrections.outcome, "open"))),
    db.update(journalEntries).set({ status: "revealed", updatedAt: now }).where(eq(journalEntries.id, id)),
  ]);
}

/**
 * Dismiss a correction the reviewer got wrong, or undo that. Undo restores `revealed`: the
 * outcome before the dismiss is not kept, and a dismissed correction was always settled.
 */
export async function setCorrectionOutcome(id: string, outcome: Extract<CorrectionOutcome, "dismissed" | "revealed">): Promise<void> {
  await getDb().update(journalCorrections).set({ outcome, updatedAt: new Date() }).where(eq(journalCorrections.id, id));
}

/** Close a revealed entry. */
export async function closeEntry(id: string): Promise<void> {
  const now = new Date();
  await getDb()
    .update(journalEntries)
    .set({ status: "closed", closedAt: now, updatedAt: now })
    .where(and(eq(journalEntries.id, id), eq(journalEntries.status, "revealed")));
}

/** Delete an entry, its corrections (cascade) and any stored photos. */
export async function deleteEntry(id: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db.delete(journalEntries).where(eq(journalEntries.id, id)).returning({ imagePaths: journalEntries.imagePaths });
  if (!row) return false;
  // phase 3: evidence — also delete observations where source = 'journal' and meta->>'entryId' = id.
  await deleteStoredFiles(row.imagePaths);
  return true;
}

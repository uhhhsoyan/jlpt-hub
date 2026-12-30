import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  journalCorrections,
  journalEntries,
  observations,
  type JournalCorrectionRow,
  type JournalEntryRow,
} from "@/lib/db/schema";
import {
  buildJournalEvidence,
  countCorrections,
  entryDateFor,
  entryListText,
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
  PracticeSurface,
  JournalStatus,
  JournalUsedWell,
  QuestionTag,
  ReviewCorrection,
  RevisionNote,
  TranscribeResult,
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

export interface HandwrittenDraftInput {
  /** The uuid the compose form made for the upload folder (`journal/<id>/…`). */
  id: string;
  imagePaths: string[];
  intent: string | null;
}

/**
 * A new handwritten draft holding its uploaded photos, dated the learner's day. Idempotent
 * on the id, so a retry after a failed transcription doesn't trip over its own row: returns
 * false when the entry already existed (and leaves it alone).
 */
export async function createHandwrittenDraft(input: HandwrittenDraftInput, now: Date = new Date()): Promise<boolean> {
  const rows = await getDb()
    .insert(journalEntries)
    .values({
      id: input.id,
      entryDate: entryDateFor(now),
      medium: "handwritten",
      status: "draft",
      originalText: "",
      intent: input.intent,
      imagePaths: input.imagePaths,
      takenAt: now,
    })
    .onConflictDoNothing({ target: journalEntries.id })
    .returning({ id: journalEntries.id });
  return rows.length > 0;
}

/**
 * Stores a transcription and moves the entry to `transcript_review`. Clears original_text so
 * the review form starts from the new transcript (a retry replaces any earlier edits). Only a
 * handwritten draft or an entry already in transcription review; false otherwise.
 */
export async function storeTranscript(id: string, result: TranscribeResult): Promise<boolean> {
  const rows = await getDb()
    .update(journalEntries)
    .set({ status: "transcript_review", transcriptRaw: result.text, transcriptFlags: result.flags, originalText: "", updatedAt: new Date() })
    .where(
      and(
        eq(journalEntries.id, id),
        eq(journalEntries.medium, "handwritten"),
        inArray(journalEntries.status, ["draft", "transcript_review"]),
      ),
    )
    .returning({ id: journalEntries.id });
  return rows.length > 0;
}

/**
 * Saves his edited transcription (and intent) before the review runs, so a failed review
 * never loses the edits. Transcription review only.
 */
export async function saveTranscriptEdit(id: string, input: DraftInput): Promise<boolean> {
  const rows = await getDb()
    .update(journalEntries)
    .set({ originalText: input.text, intent: input.intent, updatedAt: new Date() })
    .where(and(eq(journalEntries.id, id), eq(journalEntries.status, "transcript_review")))
    .returning({ id: journalEntries.id });
  return rows.length > 0;
}

/** Saves a typed draft's text and intent. False when the entry is gone, handwritten, or no longer a draft. */
export async function saveDraft(id: string, input: DraftInput): Promise<boolean> {
  const rows = await getDb()
    .update(journalEntries)
    .set({ originalText: input.text, intent: input.intent, updatedAt: new Date() })
    // Typed only: a handwritten draft gets its text from the transcription, never from this form.
    .where(and(eq(journalEntries.id, id), eq(journalEntries.status, "draft"), eq(journalEntries.medium, "typed")))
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
      transcriptRaw: journalEntries.transcriptRaw,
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
    firstLine: firstLine(entryListText(e)),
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

export interface JournalEntryQuery {
  id?: string;
  /** YYYY-MM-DD, inclusive, on entry_date. */
  from?: string;
  to?: string;
  limit: number;
}

/**
 * Entries with their corrections, newest first (entry_date, then created_at): the
 * connector's get_journal_entries. With `id`, that entry alone (or none).
 */
export async function listEntriesWithCorrections(q: JournalEntryQuery): Promise<JournalEntryWithCorrections[]> {
  if (q.id) {
    const found = await getEntry(q.id);
    return found ? [found] : [];
  }
  const db = getDb();
  const where = and(
    q.from ? gte(journalEntries.entryDate, q.from) : undefined,
    q.to ? lte(journalEntries.entryDate, q.to) : undefined,
  );
  const entries = await db
    .select()
    .from(journalEntries)
    .where(where)
    .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
    .limit(q.limit);
  if (entries.length === 0) return [];
  const corrections = await db
    .select()
    .from(journalCorrections)
    .where(inArray(journalCorrections.entryId, entries.map((e) => e.id)))
    .orderBy(asc(journalCorrections.position));
  const byEntry = new Map<string, JournalCorrectionRow[]>();
  for (const c of corrections) {
    const list = byEntry.get(c.entryId);
    if (list) list.push(c);
    else byEntry.set(c.entryId, [c]);
  }
  return entries.map((entry) => ({ entry, corrections: byEntry.get(entry.id) ?? [] }));
}

// ---- Review and recheck --------------------------------------------------------------------------

/** A correction ready to store: anchored, tags resolved; `outcome` defaults to `open` (the app's hints view). */
export type StoredCorrection = Anchored<ReviewCorrection> & { tags: QuestionTag[]; outcome?: CorrectionOutcome };

export interface StoredReview {
  corrections: StoredCorrection[];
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
  const insert = db.insert(journalCorrections).values(correctionValues(id, review.corrections));
  await db.batch([clear, insert, update]);
}

/** journal_corrections rows for an entry, shared by storeReview and createReviewedEntry. */
function correctionValues(entryId: string, corrections: StoredCorrection[]) {
  return corrections.map((c) => ({
    entryId,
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
    outcome: c.outcome ?? ("open" as const),
  }));
}

export interface ReviewedEntryInput {
  entryDate: string;
  takenAt: Date;
  medium: JournalMedium;
  prompt: string | null;
  intent: string | null;
  originalText: string;
  revisedText: string | null;
  minutes: number | null;
  surface: PracticeSurface;
  review: StoredReview;
}

/**
 * A whole reviewed entry in one transaction, already `revealed`: the connector's
 * log_journal_entry, for a review done in a claude.ai chat. Corrections go through the same
 * anchoring (prepareCorrections) and row shape as the app's review; closing and evidence are
 * closeEntry's job. Returns the new id.
 */
export async function createReviewedEntry(input: ReviewedEntryInput): Promise<string> {
  const id = randomUUID();
  const db = getDb();
  const { review } = input;
  const entry = db.insert(journalEntries).values({
    id,
    entryDate: input.entryDate,
    medium: input.medium,
    status: "revealed",
    prompt: input.prompt,
    intent: input.intent,
    originalText: input.originalText,
    revisedText: input.revisedText,
    naturalText: review.naturalText,
    naturalReading: review.naturalReading || null,
    gloss: review.gloss || null,
    naturalNotes: review.naturalNotes || null,
    usedWell: review.usedWell,
    droppedCorrections: review.dropped,
    minutes: input.minutes,
    surface: input.surface,
    model: review.model,
    promptVersion: review.promptVersion,
    takenAt: input.takenAt,
  });
  if (review.corrections.length === 0) await db.batch([entry]);
  else await db.batch([entry, db.insert(journalCorrections).values(correctionValues(id, review.corrections))]);
  return id;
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

/** Every evidence row an entry wrote: the idempotency key of closeEntry, and what deleteEntry removes. */
function journalEvidenceOf(id: string) {
  return and(eq(observations.source, "journal"), sql`${observations.meta}->>'entryId' = ${id}`);
}

export interface CloseResult {
  /** False when the entry is gone or not revealed (or already closed). */
  closed: boolean;
  /** Evidence rows written (lib/journal-core.ts buildJournalEvidence). */
  evidence: number;
}

/**
 * Close a revealed entry and write its evidence, in one transaction: delete the entry's
 * earlier `journal` observations, insert the new ones, set the status. Idempotent like
 * confirmSession: on an entry that is already closed it rewrites the evidence and keeps
 * `closed_at` (not a UI path; the connector and a repair script can use it).
 */
export async function closeEntry(id: string, now: Date = new Date()): Promise<CloseResult> {
  const found = await getEntry(id);
  if (!found || (found.entry.status !== "revealed" && found.entry.status !== "closed")) return { closed: false, evidence: 0 };
  const { entry, corrections } = found;
  const rows = buildJournalEvidence(entry, corrections);
  const db = getDb();
  const clear = db.delete(observations).where(journalEvidenceOf(id));
  const update = db
    .update(journalEntries)
    .set({ status: "closed", closedAt: entry.closedAt ?? now, updatedAt: now })
    .where(and(eq(journalEntries.id, id), inArray(journalEntries.status, ["revealed", "closed"])))
    .returning({ id: journalEntries.id });
  if (rows.length === 0) {
    const [, updated] = await db.batch([clear, update]);
    return { closed: updated.length > 0, evidence: 0 };
  }
  const [, , updated] = await db.batch([clear, db.insert(observations).values(rows), update]);
  return { closed: updated.length > 0, evidence: rows.length };
}

/** Delete an entry, its corrections (cascade), its evidence and any stored photos. */
export async function deleteEntry(id: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const db = getDb();
  const [, deleted] = await db.batch([
    db.delete(observations).where(journalEvidenceOf(id)),
    db.delete(journalEntries).where(eq(journalEntries.id, id)).returning({ imagePaths: journalEntries.imagePaths }),
  ]);
  const [row] = deleted;
  if (!row) return false;
  // Blob URLs and local /journal/<id>/page-N.jpg paths alike; then the empty local folder, if any.
  await deleteStoredFiles(row.imagePaths);
  await rm(path.join(process.cwd(), "public", "journal", id), { recursive: true, force: true }).catch(() => {});
  return true;
}

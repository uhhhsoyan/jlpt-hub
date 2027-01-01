import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { and, asc, desc, eq, gte, inArray, lt, lte, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  journalCorrections,
  journalEntries,
  journalNotes,
  observations,
  type JournalCorrectionRow,
  type JournalEntryRow,
  type JournalNoteRow,
} from "@/lib/db/schema";
import {
  buildJournalEvidence,
  countCorrections,
  daysBetween,
  encodeRailCursor,
  entryDateFor,
  entryListText,
  firstLine,
  groupByMonth,
  isOnFeed,
  journalStats,
  likePattern,
  monthKey,
  RAIL_PAGE_SIZE,
  railMarks,
  resurfaceDays,
  resurfaceSentence,
  shiftMonth,
  statusAfterReview,
  type AnchoredPraise,
  type Anchored,
  type CorrectionCounts,
  type JournalStats,
  type MonthGroup,
  type RailCursor,
} from "@/lib/journal-core";
import { deleteStoredFiles } from "@/lib/storage";
import type {
  CorrectionConfidence,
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
  /** Legacy mirror of the praise (the report and the connector read it); evidence prefers `praise`. */
  usedWell: JournalUsedWell[];
  /** The teacher's 一言 (journal-review-v2); null from the connector's log_journal_entry. */
  overall?: string | null;
  /** The used-well notes, anchored, tags resolved: stored as journal_notes kind `praise`. */
  praise?: StoredPraise[];
  model: string;
  promptVersion: string;
}

/** A praise note ready to store: anchored with context, tags resolved. */
export type StoredPraise = Omit<AnchoredPraise, "tags" | "source"> & { tags: QuestionTag[] };

/**
 * Stores a review in one transaction: clears any earlier corrections and AI praise notes,
 * inserts the new ones and moves the entry to `hints` (or straight to `revealed` when there is
 * nothing to find), freezing `originalText` (the exact text the review anchored in).
 */
export async function storeReview(id: string, originalText: string, review: StoredReview): Promise<void> {
  const db = getDb();
  const now = new Date();
  const clear = db.delete(journalCorrections).where(eq(journalCorrections.entryId, id));
  const clearPraise = db
    .delete(journalNotes)
    .where(and(eq(journalNotes.entryId, id), eq(journalNotes.kind, "praise"), eq(journalNotes.author, "ai")));
  const update = db
    .update(journalEntries)
    .set({
      status: statusAfterReview(review.corrections.length),
      overall: review.overall?.trim() || null,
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
  const praise = review.praise ?? [];
  const inserts = [
    ...(review.corrections.length > 0 ? [db.insert(journalCorrections).values(correctionValues(id, review.corrections))] : []),
    ...(praise.length > 0 ? [db.insert(journalNotes).values(praiseValues(id, praise))] : []),
  ];
  await db.batch([clear, clearPraise, ...inserts, update]);
}

/** journal_notes rows for a review's praise. */
function praiseValues(entryId: string, praise: StoredPraise[]) {
  return praise.map((p) => ({
    entryId,
    kind: "praise" as const,
    author: "ai" as const,
    quote: p.quote,
    prefix: p.prefix,
    suffix: p.suffix,
    start: p.start,
    end: p.end,
    body: p.note,
    tags: p.tags,
  }));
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
    overall: review.overall?.trim() || null,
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
  const notes = await getDb().select({ kind: journalNotes.kind, tags: journalNotes.tags }).from(journalNotes).where(eq(journalNotes.entryId, id));
  const rows = buildJournalEvidence(entry, corrections, notes);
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

// ==== Journal v2 (docs/plans/11-journal-v2.md, phase A) ==========================================

export interface JournalEntryPage extends JournalEntryWithCorrections {
  notes: JournalNoteRow[];
}

/** An entry with its corrections (position order) and margin notes (creation order): the page's data. */
export async function getEntryPage(id: string): Promise<JournalEntryPage | null> {
  const db = getDb();
  const [found, notes] = await Promise.all([
    getEntry(id),
    db.select().from(journalNotes).where(eq(journalNotes.entryId, id)).orderBy(asc(journalNotes.createdAt)),
  ]);
  return found ? { ...found, notes } : null;
}

/** The newest entry dated `day`, any status or medium: what /journal shows. */
export async function findEntryForDay(day: string): Promise<JournalEntryRow | null> {
  const [row] = await getDb()
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.entryDate, day))
    .orderBy(desc(journalEntries.createdAt), desc(journalEntries.id))
    .limit(1);
  return row ?? null;
}

/**
 * Today's typed draft, created empty when there is none. The blank page calls this on the
 * first keystroke, so opening /journal never leaves an empty row behind.
 */
export async function ensureTodayDraft(now: Date = new Date()): Promise<{ id: string; created: boolean }> {
  const day = entryDateFor(now);
  const db = getDb();
  const [existing] = await db
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(and(eq(journalEntries.entryDate, day), eq(journalEntries.status, "draft"), eq(journalEntries.medium, "typed")))
    .orderBy(desc(journalEntries.createdAt))
    .limit(1);
  if (existing) return { id: existing.id, created: false };
  const id = await createDraft({ text: "", intent: null }, now);
  return { id, created: true };
}

export type AutosaveOutcome = "saved" | "unchanged" | "not_draft";

/**
 * Autosave: writes a typed draft's text and intent only when they differ from what is stored,
 * so repeating the same save is a no-op. `not_draft` when the entry is gone, handwritten, or
 * already reviewed (a stale tab).
 */
export async function autosaveDraft(id: string, input: DraftInput): Promise<AutosaveOutcome> {
  const db = getDb();
  const changed = await db
    .update(journalEntries)
    .set({ originalText: input.text, intent: input.intent, updatedAt: new Date() })
    .where(
      and(
        eq(journalEntries.id, id),
        eq(journalEntries.status, "draft"),
        eq(journalEntries.medium, "typed"),
        or(ne(journalEntries.originalText, input.text), sql`${journalEntries.intent} is distinct from ${input.intent}`),
      ),
    )
    .returning({ id: journalEntries.id });
  if (changed.length > 0) return "saved";
  const [row] = await db.select({ status: journalEntries.status, medium: journalEntries.medium }).from(journalEntries).where(eq(journalEntries.id, id));
  return row && row.status === "draft" && row.medium === "typed" ? "unchanged" : "not_draft";
}

/** Saves his attempt (and optional confidence) on an open correction. False when it is no longer open. */
export async function saveAttempt(correctionId: string, attempt: string, confidence: CorrectionConfidence | null | undefined): Promise<boolean> {
  const rows = await getDb()
    .update(journalCorrections)
    .set({ attempt, ...(confidence !== undefined ? { confidence } : {}), updatedAt: new Date() })
    .where(and(eq(journalCorrections.id, correctionId), eq(journalCorrections.outcome, "open")))
    .returning({ id: journalCorrections.id });
  return rows.length > 0;
}

/**
 * The v2 status rule in SQL (lib/journal-core.ts statusAfterSettling): `hints` → `revealed`
 * once no correction is open. Run as the last statement of a batch, so it sees the batch's
 * own outcome changes.
 */
function settleStatus(id: string, now: Date) {
  return getDb()
    .update(journalEntries)
    .set({ status: "revealed", updatedAt: now })
    .where(
      and(
        eq(journalEntries.id, id),
        eq(journalEntries.status, "hints"),
        sql`not exists (select 1 from ${journalCorrections} where ${journalCorrections.entryId} = ${id} and ${journalCorrections.outcome} = 'open')`,
      ),
    );
}

export interface CheckApplied {
  /** The outcome per correction checked; only ones still open change. */
  outcomes: Map<string, "self-fixed" | "revealed">;
  /** revised_text derived from every attempt (applyAttempts), or null when none. */
  revisedText: string | null;
  /** Errors the attempts introduced; null leaves the stored notes as they are (not the final check). */
  revisionNotes: RevisionNote[] | null;
}

/** Applies a per-note recheck in one transaction: outcomes, revised_text (and notes), then the status rule. */
export async function applyChecks(id: string, result: CheckApplied): Promise<void> {
  const db = getDb();
  const now = new Date();
  const ids = (o: "self-fixed" | "revealed") => [...result.outcomes].filter(([, v]) => v === o).map(([cid]) => cid);
  const mark = (o: "self-fixed" | "revealed", list: string[]) =>
    db
      .update(journalCorrections)
      .set({ outcome: o, updatedAt: now })
      .where(and(eq(journalCorrections.entryId, id), eq(journalCorrections.outcome, "open"), inArray(journalCorrections.id, list)));
  const fixed = ids("self-fixed");
  const revealed = ids("revealed");
  const entry = db
    .update(journalEntries)
    .set({ revisedText: result.revisedText, ...(result.revisionNotes !== null ? { revisionNotes: result.revisionNotes } : {}), updatedAt: now })
    .where(and(eq(journalEntries.id, id), eq(journalEntries.status, "hints")));
  const marks = [...(fixed.length > 0 ? [mark("self-fixed", fixed)] : []), ...(revealed.length > 0 ? [mark("revealed", revealed)] : [])];
  await db.batch([entry, ...marks, settleStatus(id, now)]);
}

/** "答えを見る" on one note: that correction revealed, then the status rule. False when it was not open. */
export async function revealCorrection(id: string, correctionId: string): Promise<boolean> {
  const db = getDb();
  const now = new Date();
  const [updated] = await db.batch([
    db
      .update(journalCorrections)
      .set({ outcome: "revealed", updatedAt: now })
      .where(and(eq(journalCorrections.id, correctionId), eq(journalCorrections.entryId, id), eq(journalCorrections.outcome, "open")))
      .returning({ id: journalCorrections.id }),
    settleStatus(id, now),
  ]);
  return updated.length > 0;
}

/** Resolve a margin note (or undo it). Resolved notes stay listed under "resolved". */
export async function setNoteResolved(noteId: string, resolved: boolean): Promise<string | null> {
  const now = new Date();
  const [row] = await getDb()
    .update(journalNotes)
    .set({ resolvedAt: resolved ? now : null, updatedAt: now })
    .where(eq(journalNotes.id, noteId))
    .returning({ entryId: journalNotes.entryId });
  return row?.entryId ?? null;
}

export async function getNote(noteId: string): Promise<JournalNoteRow | null> {
  const [row] = await getDb().select().from(journalNotes).where(eq(journalNotes.id, noteId));
  return row ?? null;
}

// ---- The rail --------------------------------------------------------------------------------------

export interface RailEntry {
  id: string;
  entryDate: string;
  medium: JournalMedium;
  status: JournalStatus;
  firstLine: string;
  marks: ReturnType<typeof railMarks>;
}

export interface RailPage {
  groups: MonthGroup<RailEntry>[];
  /** Pass back for the next page; null at the end. */
  nextCursor: string | null;
}

/** created_at with microseconds, so the keyset cursor never skips a row created in the same millisecond. */
const createdAtText = sql<string>`to_char(${journalEntries.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * One page of the rail, newest first (entry_date, created_at, id), grouped by month, with each
 * entry's first line and marks. `q` filters original_text and natural_text with ILIKE.
 */
export async function listRail(opts: { cursor?: RailCursor | null; q?: string | null; limit?: number } = {}): Promise<RailPage> {
  const db = getDb();
  const limit = Math.max(1, Math.min(opts.limit ?? RAIL_PAGE_SIZE, 100));
  const c = opts.cursor;
  const pattern = opts.q ? likePattern(opts.q) : null;
  const rows = await db
    .select({
      id: journalEntries.id,
      entryDate: journalEntries.entryDate,
      medium: journalEntries.medium,
      status: journalEntries.status,
      originalText: journalEntries.originalText,
      transcriptRaw: journalEntries.transcriptRaw,
      createdAt: createdAtText,
      usedWellCount: sql<number>`jsonb_array_length(${journalEntries.usedWell})`,
    })
    .from(journalEntries)
    .where(
      and(
        c
          ? sql`(${journalEntries.entryDate}, ${journalEntries.createdAt}, ${journalEntries.id}) < (${c.entryDate}::date, ${c.createdAt}::timestamptz, ${c.id}::uuid)`
          : undefined,
        pattern ? or(sql`${journalEntries.originalText} ilike ${pattern}`, sql`${journalEntries.naturalText} ilike ${pattern}`) : undefined,
      ),
    )
    .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt), desc(journalEntries.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const entries = await withMarks(page);
  const last = page[page.length - 1];
  return {
    groups: groupByMonth(entries),
    nextCursor: rows.length > limit && last ? encodeRailCursor({ entryDate: last.entryDate, createdAt: last.createdAt, id: last.id }) : null,
  };
}

async function withMarks(
  rows: { id: string; entryDate: string; medium: JournalMedium; status: JournalStatus; originalText: string; transcriptRaw: string | null; usedWellCount: number }[],
): Promise<RailEntry[]> {
  if (rows.length === 0) return [];
  const db = getDb();
  const ids = rows.map((r) => r.id);
  const [corrections, praise] = await Promise.all([
    db
      .select({ entryId: journalCorrections.entryId, outcome: journalCorrections.outcome, severity: journalCorrections.severity })
      .from(journalCorrections)
      .where(inArray(journalCorrections.entryId, ids)),
    db
      .select({ entryId: journalNotes.entryId, n: sql<number>`count(*)::int` })
      .from(journalNotes)
      .where(and(inArray(journalNotes.entryId, ids), eq(journalNotes.kind, "praise")))
      .groupBy(journalNotes.entryId),
  ]);
  const byEntry = new Map<string, { outcome: CorrectionOutcome; severity: JournalCorrectionRow["severity"] }[]>();
  for (const x of corrections) byEntry.set(x.entryId, [...(byEntry.get(x.entryId) ?? []), x]);
  const praiseBy = new Map(praise.map((p) => [p.entryId, Number(p.n)]));
  return rows.map((r) => {
    const counts = countCorrections(byEntry.get(r.id) ?? []);
    const praiseCount = praiseBy.get(r.id) ?? Number(r.usedWellCount ?? 0);
    return {
      id: r.id,
      entryDate: r.entryDate,
      medium: r.medium,
      status: r.status,
      firstLine: firstLine(entryListText(r), 40),
      marks: railMarks(r.status, { corrections: counts.total, praise: praiseCount, selfFixed: counts.selfFixed }),
    };
  });
}

export interface CalendarMonth {
  /** "2026-12" */
  key: string;
  /** Each day with an entry, and the newest entry that day. */
  days: { date: string; id: string }[];
}

/** The mini calendar's filled days for a "YYYY-MM" month. */
export async function monthCalendar(key: string): Promise<CalendarMonth> {
  const from = `${key}-01`;
  const to = `${shiftMonth(key, 1)}-01`;
  const rows = await getDb()
    .select({ id: journalEntries.id, entryDate: journalEntries.entryDate })
    .from(journalEntries)
    .where(and(gte(journalEntries.entryDate, from), lt(journalEntries.entryDate, to)))
    .orderBy(asc(journalEntries.entryDate), desc(journalEntries.createdAt));
  const days: { date: string; id: string }[] = [];
  for (const r of rows) if (!days.some((d) => d.date === r.entryDate)) days.push({ date: r.entryDate, id: r.id });
  return { key: monthKey(from), days };
}

/** The entries either side of one in rail order, for j/k and ←/→. */
export async function adjacentEntries(entry: { id: string; entryDate: string; createdAt: Date }): Promise<{ newer: string | null; older: string | null }> {
  const db = getDb();
  // Microseconds come from the row itself, so the entry never counts as its own neighbour.
  const self = sql`(select ${journalEntries.entryDate}, ${journalEntries.createdAt}, ${journalEntries.id} from ${journalEntries} where ${journalEntries.id} = ${entry.id})`;
  const tuple = sql`(${journalEntries.entryDate}, ${journalEntries.createdAt}, ${journalEntries.id})`;
  const [older, newer] = await Promise.all([
    db
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(sql`${tuple} < ${self}`)
      .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt), desc(journalEntries.id))
      .limit(1),
    db
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(sql`${tuple} > ${self}`)
      .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalEntries.id))
      .limit(1),
  ]);
  return { newer: newer[0]?.id ?? null, older: older[0]?.id ?? null };
}

export interface Resurfaced {
  id: string;
  entryDate: string;
  daysAgo: number;
  sentence: string;
}

/**
 * The foot line "30日前のあなた": one sentence from a reviewed entry 30 days back, else 7, else
 * the oldest reviewed entry before today. Null when there is none.
 */
export async function resurface(today: string): Promise<Resurfaced | null> {
  const db = getDb();
  const reviewed = and(ne(journalEntries.status, "draft"), ne(journalEntries.status, "transcript_review"), ne(journalEntries.originalText, ""));
  const pick = { id: journalEntries.id, entryDate: journalEntries.entryDate, originalText: journalEntries.originalText };
  const [d30, d7] = resurfaceDays(today);
  const near = await db
    .select(pick)
    .from(journalEntries)
    .where(and(reviewed, inArray(journalEntries.entryDate, [d30, d7])))
    .orderBy(asc(journalEntries.createdAt));
  const chosen =
    near.find((r) => r.entryDate === d30) ??
    near.find((r) => r.entryDate === d7) ??
    (await db.select(pick).from(journalEntries).where(and(reviewed, lt(journalEntries.entryDate, today))).orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt)).limit(1))[0];
  if (!chosen) return null;
  const sentence = resurfaceSentence(chosen.originalText);
  return sentence ? { id: chosen.id, entryDate: chosen.entryDate, daysAgo: daysBetween(chosen.entryDate, today), sentence } : null;
}

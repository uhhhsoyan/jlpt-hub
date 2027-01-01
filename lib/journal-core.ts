import { FEED_TIME_ZONE } from "./study-feed.ts";
import {
  JOURNAL_SEVERITIES,
  RECHECK_VERDICTS,
  TRANSCRIPT_FLAG_KINDS,
  type CorrectionConfidence,
  type CorrectionOutcome,
  type ExtractedTag,
  type ItemKind,
  type JournalMedium,
  type JournalSeverity,
  type JournalStatus,
  type JournalNoteKind,
  type JournalUsedWell,
  type QuestionTag,
  type RecheckResult,
  type RecheckVerdict,
  type ReviewCorrection,
  type ReviewResult,
  type ReviewUsedWell,
  type RevisionNote,
  type TranscribeResult,
  type TranscriptFlag,
  type TranscriptFlagKind,
} from "./types.ts";

/**
 * The journal's pure rules (docs/plans/10-journal.md): entry dates, anchoring a correction's
 * quote in the frozen text, status transitions, outcome counts, the hint view that never
 * carries a fix, and validation of the two model results. No DB and no path aliases, so it
 * unit-tests under plain `node --test`; lib/journal.ts and lib/journal-feedback.ts call it.
 */

/** Longest entry the review accepts (characters). A journal entry is a few sentences, not an essay. */
export const MAX_ENTRY_CHARS = 4000;
/** Longest "what I meant" line. */
export const MAX_INTENT_CHARS = 500;
/** At most this many `unnatural` notes per entry; errors are never capped. */
export const MAX_UNNATURAL = 3;
/** At most this many used-well notes per entry. */
export const MAX_USED_WELL = 3;

// ---- Dates -----------------------------------------------------------------------------------

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** The learner's calendar day (YYYY-MM-DD) for an instant, in FEED_TIME_ZONE by default. */
export function entryDateFor(at: Date, timeZone: string = FEED_TIME_ZONE): string {
  let f = dayFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    dayFormatters.set(timeZone, f);
  }
  const parts = f.formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** "2026-12" for a YYYY-MM-DD. */
export function monthKey(day: string): string {
  return day.slice(0, 7);
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "December 2026" for "2026-12". */
export function monthLabel(key: string): string {
  const [y, m] = key.split("-");
  return `${MONTH_NAMES[Number(m) - 1] ?? m} ${y}`;
}

/** The Monday on or before a YYYY-MM-DD: the first day of "this week". */
export function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00.000Z`);
  const back = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/** The first non-empty line, cut to `max` characters with an ellipsis. */
export function firstLine(text: string, max = 60): string {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : line;
}

export interface MonthGroup<T> {
  key: string;
  label: string;
  entries: T[];
}

/** Entries (already newest first) grouped by month, in the order they come. */
export function groupByMonth<T extends { entryDate: string }>(entries: T[]): MonthGroup<T>[] {
  const groups: MonthGroup<T>[] = [];
  for (const e of entries) {
    const key = monthKey(e.entryDate);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.entries.push(e);
    else groups.push({ key, label: monthLabel(key), entries: [e] });
  }
  return groups;
}

// ---- Anchoring ---------------------------------------------------------------------------------

/**
 * Index of the `occurrence`-th (0-based) appearance of `quote` in `text`, counting
 * non-overlapping matches left to right, or -1. An empty quote never anchors.
 */
export function findOccurrence(text: string, quote: string, occurrence: number): number {
  if (!quote || !Number.isInteger(occurrence) || occurrence < 0) return -1;
  let from = 0;
  for (let n = 0; ; n++) {
    const at = text.indexOf(quote, from);
    if (at === -1) return -1;
    if (n === occurrence) return at;
    from = at + quote.length;
  }
}

export interface Anchorable {
  quote: string;
  occurrence: number;
}

/** A correction with its derived offsets into the text (JS string indices) and its order. */
export type Anchored<T> = T & { start: number; end: number; position: number };

/**
 * Finds each correction's quote at its occurrence. Ones that do not anchor are dropped and
 * counted; the rest are ordered by where they start (then end, then input order) and numbered.
 */
export function anchorCorrections<T extends Anchorable>(text: string, corrections: T[]): { anchored: Anchored<T>[]; dropped: number } {
  const found: { c: T; start: number; end: number; i: number }[] = [];
  let dropped = 0;
  corrections.forEach((c, i) => {
    const start = findOccurrence(text, c.quote, c.occurrence);
    if (start === -1) dropped += 1;
    else found.push({ c, start, end: start + c.quote.length, i });
  });
  found.sort((a, b) => a.start - b.start || a.end - b.end || a.i - b.i);
  return { anchored: found.map((f, position) => ({ ...f.c, start: f.start, end: f.end, position })), dropped };
}

/** A bracketed segment, `[umbrella]`: the learner's "I did not know how to say this". */
const GAP_QUOTE = /^\[[^\[\]]+\]$/;

/** kebab-case, lower; a bracketed quote is always `gap`; empty → `other`. */
export function normalizeCategory(raw: string, quote = ""): string {
  if (GAP_QUOTE.test(quote.trim())) return "gap";
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return s || "other";
}

/** "word choice" for "word-choice". */
export function categoryLabel(category: string): string {
  return category.replace(/-/g, " ");
}

/**
 * What the review's corrections become before they are stored: anchored in the frozen text
 * (failures dropped and counted), `unnatural` notes beyond MAX_UNNATURAL left out in the
 * model's order, then numbered by position in the text. `kanji-recall` corrections (a word
 * he circled on paper) are never capped: he asked for each one.
 */
export function prepareCorrections<T extends ReviewCorrection>(
  text: string,
  corrections: T[],
): { corrections: Anchored<T>[]; dropped: number; overCap: number } {
  const { anchored, dropped } = anchorCorrections(text, corrections.map((c, i) => ({ ...c, i })));
  const byModelOrder = [...anchored].sort((a, b) => a.i - b.i);
  const keep = new Set<number>();
  let unnatural = 0;
  let overCap = 0;
  for (const c of byModelOrder) {
    if (c.severity === "unnatural" && c.category !== "kanji-recall") {
      if (unnatural >= MAX_UNNATURAL) {
        overCap += 1;
        continue;
      }
      unnatural += 1;
    }
    keep.add(c.i);
  }
  const kept = anchored.filter((c) => keep.has(c.i)).map((c, position) => {
    const { i: _i, ...rest } = c;
    void _i;
    // Omit<T & {i}, "i"> is T again, which TypeScript cannot see through for a generic T.
    return { ...rest, position } as unknown as Anchored<T>;
  });
  return { corrections: kept, dropped, overCap };
}

// ---- Status ------------------------------------------------------------------------------------

/** The legal moves. Typed entries skip transcript_review; nothing leaves `closed`. */
export function nextStatuses(from: JournalStatus, medium: JournalMedium = "typed"): readonly JournalStatus[] {
  switch (from) {
    case "draft":
      return medium === "handwritten" ? ["transcript_review"] : ["hints"];
    case "transcript_review":
      return medium === "handwritten" ? ["hints"] : [];
    case "hints":
      return ["revealed"];
    case "revealed":
      return ["closed"];
    case "closed":
      return [];
  }
}

export function canTransition(from: JournalStatus, to: JournalStatus, medium: JournalMedium = "typed"): boolean {
  return nextStatuses(from, medium).includes(to);
}

const STATUS_WORD: Record<JournalStatus, string> = {
  draft: "a draft",
  transcript_review: "an entry in transcription review",
  hints: "an entry showing hints",
  revealed: "a revealed entry",
  closed: "a closed entry",
};

/** Throws the message the page shows when a move is not allowed (a stale tab, a double click). */
export function assertTransition(from: JournalStatus, to: JournalStatus, medium: JournalMedium = "typed"): void {
  if (!canTransition(from, to, medium)) {
    throw new Error(`This is ${STATUS_WORD[from]}, so it can't move to "${to}". Reload the page.`);
  }
}

/**
 * Transcription runs on a handwritten draft (the first try, or a retry after it failed) and
 * again from transcription review ("Retry transcription"); never once the review has run.
 */
export function canTranscribe(status: JournalStatus, medium: JournalMedium): boolean {
  return medium === "handwritten" && (status === "draft" || status === "transcript_review");
}

/** Only a draft's text and intent can change; the review freezes original_text. */
export function isEditable(status: JournalStatus): boolean {
  return status === "draft";
}

/** Statuses that appear on the home feed (drafts stay off it). */
export function isOnFeed(status: JournalStatus): boolean {
  return status === "hints" || status === "revealed" || status === "closed";
}

// ---- Handwritten -------------------------------------------------------------------------------

/** At most this many flags kept from one transcription. */
export const MAX_TRANSCRIPT_FLAGS = 40;
/** At most this many alternatives per uncertain flag. */
export const MAX_FLAG_ALTERNATIVES = 4;

/**
 * The text an entry shows in lists and on the feed: original_text, except for a handwritten
 * entry whose transcription is not confirmed yet (draft or transcript_review), which shows
 * the model's transcript_raw (empty until a transcription has run).
 */
export function entryListText(e: { medium: JournalMedium; status: JournalStatus; originalText: string; transcriptRaw: string | null }): string {
  if (e.medium === "handwritten" && (e.status === "draft" || e.status === "transcript_review")) return e.transcriptRaw ?? "";
  return e.originalText;
}

/** The circled words still present in the confirmed text, in flag order, each once: review's extra context. */
export function circledWords(text: string, flags: TranscriptFlag[] | null | undefined): string[] {
  const out: string[] = [];
  for (const f of flags ?? []) {
    if (f.kind !== "circled") continue;
    const q = f.quote.trim();
    if (q && text.includes(q) && !out.includes(q)) out.push(q);
  }
  return out;
}

export interface TranscriptSegment {
  text: string;
  /** Indexes into the flags list of the uncertain flags covering this stretch; empty for plain text. */
  flags: number[];
}

/**
 * transcript_raw cut so each uncertain flag's quote (its first occurrence) is its own
 * segment, for highlighting. Circled flags are listed apart, not marked in the text.
 */
export function transcriptSegments(text: string, flags: TranscriptFlag[] | null | undefined): TranscriptSegment[] {
  const spans: { id: string; start: number; end: number; severity: JournalSeverity }[] = [];
  (flags ?? []).forEach((f, i) => {
    if (f.kind !== "uncertain") return;
    const start = findOccurrence(text, f.quote, 0);
    if (start !== -1) spans.push({ id: String(i), start, end: start + f.quote.length, severity: "unnatural" });
  });
  return segmentText(text, spans).map((seg) => ({ text: seg.text, flags: seg.ids.map(Number) }));
}

// ---- Outcomes ----------------------------------------------------------------------------------

export interface CorrectionCounts {
  /** Every correction that is not dismissed. */
  total: number;
  errors: number;
  unnatural: number;
  open: number;
  selfFixed: number;
  revealed: number;
  /** Shown only so the page can say how many were set aside; never part of any other count. */
  dismissed: number;
}

export function countCorrections(corrections: { outcome: CorrectionOutcome; severity: JournalSeverity }[]): CorrectionCounts {
  const c: CorrectionCounts = { total: 0, errors: 0, unnatural: 0, open: 0, selfFixed: 0, revealed: 0, dismissed: 0 };
  for (const x of corrections) {
    if (x.outcome === "dismissed") {
      c.dismissed += 1;
      continue;
    }
    c.total += 1;
    if (x.severity === "error") c.errors += 1;
    else c.unnatural += 1;
    if (x.outcome === "open") c.open += 1;
    else if (x.outcome === "self-fixed") c.selfFixed += 1;
    else c.revealed += 1;
  }
  return c;
}

/** Self-fixed share of the corrections that were settled (self-fixed + revealed), or null when none were. */
export function selfFixRate(counts: Pick<CorrectionCounts, "selfFixed" | "revealed">): number | null {
  const settled = counts.selfFixed + counts.revealed;
  return settled === 0 ? null : counts.selfFixed / settled;
}

export interface JournalStats {
  /** Reviewed entries (not drafts) dated this week, Monday on. */
  thisWeek: number;
  selfFixed: number;
  settled: number;
  selfFixRate: number | null;
}

/** The /journal header strip. Drafts count toward nothing; dismissed corrections are already out of `counts`. */
export function journalStats(entries: { entryDate: string; status: JournalStatus; counts: CorrectionCounts }[], today: string): JournalStats {
  const from = weekStart(today);
  let thisWeek = 0;
  let selfFixed = 0;
  let revealed = 0;
  for (const e of entries) {
    if (e.status === "draft") continue;
    if (e.entryDate >= from && e.entryDate <= today) thisWeek += 1;
    selfFixed += e.counts.selfFixed;
    revealed += e.counts.revealed;
  }
  return { thisWeek, selfFixed, settled: selfFixed + revealed, selfFixRate: selfFixRate({ selfFixed, revealed }) };
}

/**
 * The outcome each open correction gets from a recheck: `fixed` → self-fixed, anything else
 * (including a correction the model skipped) → revealed. Corrections that are not open keep theirs.
 */
export function recheckOutcomes(
  corrections: { id: string; position: number; outcome: CorrectionOutcome }[],
  verdicts: RecheckResult["verdicts"],
): Map<string, "self-fixed" | "revealed"> {
  const byPosition = new Map<number, RecheckVerdict>();
  for (const v of verdicts) if (!byPosition.has(v.position)) byPosition.set(v.position, v.verdict);
  const out = new Map<string, "self-fixed" | "revealed">();
  for (const c of corrections) {
    if (c.outcome !== "open") continue;
    out.set(c.id, byPosition.get(c.position) === "fixed" ? "self-fixed" : "revealed");
  }
  return out;
}

/** True when the revision changes nothing but whitespace or width: no model call needed. */
export function isUnchangedRevision(original: string, revised: string): boolean {
  const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
  return norm(original) === norm(revised);
}

// ---- Hints -------------------------------------------------------------------------------------

/** What the hints view may know about a correction. Never the fix, its reading, the explanation or tags. */
export interface CorrectionHint {
  id: string;
  quote: string;
  start: number;
  end: number;
  severity: JournalSeverity;
  category: string;
  hint: string;
}

/** Picks the hint fields by name, so a new column on the row never leaks into the hints payload. */
export function toHint(c: CorrectionHint & Record<string, unknown>): CorrectionHint {
  return { id: c.id, quote: c.quote, start: c.start, end: c.end, severity: c.severity, category: c.category, hint: c.hint };
}

export interface TextSegment {
  text: string;
  start: number;
  end: number;
  /** Corrections covering this stretch, in position order; empty for plain text. */
  ids: string[];
  /** The strongest severity among them, or null for plain text. */
  severity: JournalSeverity | null;
}

/**
 * The text cut at every span boundary, so overlapping spans still render: each segment lists
 * the corrections that cover it. Spans outside the text are clipped; empty ones ignored.
 */
export function segmentText(text: string, spans: { id: string; start: number; end: number; severity: JournalSeverity }[]): TextSegment[] {
  const clipped = spans
    .map((s) => ({ ...s, start: Math.max(0, Math.min(s.start, text.length)), end: Math.max(0, Math.min(s.end, text.length)) }))
    .filter((s) => s.end > s.start);
  const cuts = new Set<number>([0, text.length]);
  for (const s of clipped) {
    cuts.add(s.start);
    cuts.add(s.end);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const out: TextSegment[] = [];
  for (let k = 0; k < points.length - 1; k++) {
    const start = points[k];
    const end = points[k + 1];
    if (end <= start) continue;
    const covering = clipped.filter((s) => s.start <= start && s.end >= end);
    out.push({
      text: text.slice(start, end),
      start,
      end,
      ids: covering.map((s) => s.id),
      severity: covering.length === 0 ? null : covering.some((s) => s.severity === "error") ? "error" : "unnatural",
    });
  }
  return out;
}

// ---- Queue a word ------------------------------------------------------------------------------

/** "Queue this word" is offered for a gap or a vocab-tagged correction that has a fix to queue. */
export function isQueueable(c: { category: string; fix: string; tags: { kind: ItemKind }[] }): boolean {
  if (!c.fix.trim()) return false;
  return c.category === "gap" || c.tags.some((t) => t.kind === "vocab");
}

// ---- Evidence (phase 3) -------------------------------------------------------------------------

/** One `observations` row an entry writes when it is closed. */
export interface JournalEvidenceRow {
  itemId: string;
  source: "journal";
  kind: "exposure";
  /** false for a correction (the item he needed, or the one he produced); true for a used-well note. */
  correct: boolean;
  occurredAt: Date;
  /** `entryId` is the idempotency key: closing again deletes every row carrying it first. */
  meta: { entryId: string; production: true; correctionId?: string; usedWell?: true };
}

/** The resolved item ids among a tag list, each once, in tag order. Unresolved tags write nothing. */
function resolvedItemIds(tags: QuestionTag[] | null | undefined): string[] {
  const out: string[] = [];
  for (const t of tags ?? []) if (t.itemId && !out.includes(t.itemId)) out.push(t.itemId);
  return out;
}

/**
 * The evidence a closed entry writes (docs/plans/10-journal.md, "Evidence"): one `exposure`
 * row per resolved tag of every correction that is not dismissed (`correct: false`; a
 * correction tagged with the needed item and the one he produced writes one row for each),
 * and one per resolved tag of every used-well note (`correct: true`). Exposure keeps it out
 * of accuracy and the weak list (lib/weakness.ts reads `answer` rows only). Every row is
 * dated `takenAt`, when he wrote the entry, as a practice session's rows are dated when the
 * page was done rather than when it was confirmed.
 */
export function buildJournalEvidence(
  entry: { id: string; takenAt: Date; usedWell: JournalUsedWell[] | null | undefined },
  corrections: { id: string; outcome: CorrectionOutcome; tags: QuestionTag[] | null | undefined }[],
  /**
   * The entry's `journal_notes` (plan 11). Its `praise` rows are the used-well source when there
   * are any; an entry reviewed before them (or logged from a chat) has none and falls back to the
   * legacy `used_well` jsonb, so nothing is counted twice.
   */
  notes: { kind: JournalNoteKind; tags: QuestionTag[] | null | undefined }[] = [],
): JournalEvidenceRow[] {
  const rows: JournalEvidenceRow[] = [];
  const base = { source: "journal" as const, kind: "exposure" as const, occurredAt: entry.takenAt };
  for (const c of corrections) {
    if (c.outcome === "dismissed") continue;
    for (const itemId of resolvedItemIds(c.tags)) {
      rows.push({ ...base, itemId, correct: false, meta: { entryId: entry.id, correctionId: c.id, production: true } });
    }
  }
  const praise = notes.filter((n) => n.kind === "praise");
  const usedWell: { tags: QuestionTag[] | null | undefined }[] = praise.length > 0 ? praise : (entry.usedWell ?? []);
  for (const u of usedWell) {
    for (const itemId of resolvedItemIds(u.tags)) {
      rows.push({ ...base, itemId, correct: true, meta: { entryId: entry.id, production: true, usedWell: true } });
    }
  }
  return rows;
}

// ---- Model results -----------------------------------------------------------------------------

const ITEM_KINDS: readonly ItemKind[] = ["vocab", "kanji", "grammar"];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function field(obj: Record<string, unknown>, key: string, where: string): unknown {
  if (!(key in obj)) throw new Error(`The model's ${where} is missing "${key}".`);
  return obj[key];
}

function str(obj: Record<string, unknown>, key: string, where: string): string {
  const v = field(obj, key, where);
  if (typeof v !== "string") throw new Error(`The model's ${where} has a non-text "${key}".`);
  return v;
}

function arr(obj: Record<string, unknown>, key: string, where: string): unknown[] {
  const v = field(obj, key, where);
  if (!Array.isArray(v)) throw new Error(`The model's ${where} has a non-list "${key}".`);
  return v;
}

function tagsOf(raw: unknown[]): ExtractedTag[] {
  const out: ExtractedTag[] = [];
  for (const t of raw) {
    if (!isObject(t) || typeof t.text !== "string" || !ITEM_KINDS.includes(t.kind as ItemKind)) continue;
    const text = t.text.trim();
    if (text && !out.some((o) => o.kind === t.kind && o.text === text)) out.push({ kind: t.kind as ItemKind, text });
  }
  return out;
}

/**
 * The `review` result, checked after JSON.parse: shape and enums must hold (structured output
 * guarantees them, so a miss is a real failure and throws), text fields are trimmed except
 * `quote`, which must stay character for character. Bad tags are dropped, not fatal.
 */
export function parseReviewResult(raw: unknown): ReviewResult {
  if (!isObject(raw)) throw new Error("The model's review is not an object.");
  const corrections: ReviewCorrection[] = arr(raw, "corrections", "review").map((c, i) => {
    const where = `correction ${i + 1}`;
    if (!isObject(c)) throw new Error(`The model's ${where} is not an object.`);
    const severity = str(c, "severity", where);
    if (!(JOURNAL_SEVERITIES as readonly string[]).includes(severity)) throw new Error(`The model's ${where} has an unknown severity "${severity}".`);
    const occurrence = field(c, "occurrence", where);
    if (typeof occurrence !== "number" || !Number.isInteger(occurrence)) throw new Error(`The model's ${where} has a non-integer occurrence.`);
    const quote = str(c, "quote", where);
    return {
      quote,
      occurrence,
      fix: str(c, "fix", where).trim(),
      fixReading: str(c, "fixReading", where).trim(),
      severity: severity as JournalSeverity,
      category: normalizeCategory(str(c, "category", where), quote),
      hint: str(c, "hint", where).trim(),
      explanation: str(c, "explanation", where).trim(),
      tags: tagsOf(arr(c, "tags", where)),
    };
  });
  const usedWell: ReviewUsedWell[] = arr(raw, "usedWell", "review")
    .map((u, i) => {
      const where = `used-well note ${i + 1}`;
      if (!isObject(u)) throw new Error(`The model's ${where} is not an object.`);
      const occurrence = field(u, "occurrence", where);
      if (typeof occurrence !== "number" || !Number.isInteger(occurrence)) throw new Error(`The model's ${where} has a non-integer occurrence.`);
      // The quote anchors like a correction's, so it stays character for character.
      return { quote: str(u, "quote", where), occurrence, note: str(u, "note", where).trim(), tags: tagsOf(arr(u, "tags", where)) };
    })
    .filter((u) => u.quote.trim() || u.note)
    .slice(0, MAX_USED_WELL);
  const naturalText = str(raw, "naturalText", "review").trim();
  if (!naturalText) throw new Error("The model returned no natural version.");
  return {
    corrections,
    naturalText,
    naturalReading: str(raw, "naturalReading", "review").trim(),
    gloss: str(raw, "gloss", "review").trim(),
    naturalNotes: str(raw, "naturalNotes", "review").trim(),
    usedWell,
    overall: str(raw, "overall", "review").trim(),
  };
}

/**
 * The `transcribe` result, checked after JSON.parse. The text keeps its line breaks and is
 * trimmed only at the ends; an empty one throws. Flags must have a known kind (structured
 * output guarantees it, so a miss throws); a flag whose quote is not in the text is dropped,
 * as are repeats. Circled flags carry no alternatives.
 */
export function parseTranscribeResult(raw: unknown): TranscribeResult {
  if (!isObject(raw)) throw new Error("The model's transcription is not an object.");
  const text = str(raw, "text", "transcription").replace(/\r\n?/g, "\n").trim();
  if (!text) throw new Error("The transcription came back empty. Check that the photos show the page, then try again.");
  const flags: TranscriptFlag[] = [];
  arr(raw, "flags", "transcription").forEach((f, i) => {
    const where = `transcription flag ${i + 1}`;
    if (!isObject(f)) throw new Error(`The model's ${where} is not an object.`);
    const kind = str(f, "kind", where);
    if (!(TRANSCRIPT_FLAG_KINDS as readonly string[]).includes(kind)) throw new Error(`The model's ${where} has an unknown kind "${kind}".`);
    const quote = str(f, "quote", where);
    if (!quote.trim() || !text.includes(quote)) return;
    if (flags.some((x) => x.kind === kind && x.quote === quote)) return;
    const alternatives: string[] = [];
    if (kind === "uncertain") {
      for (const a of arr(f, "alternatives", where)) {
        if (typeof a !== "string") continue;
        const alt = a.trim();
        if (alt && alt !== quote && !alternatives.includes(alt)) alternatives.push(alt);
      }
    }
    flags.push({ quote, alternatives: alternatives.slice(0, MAX_FLAG_ALTERNATIVES), note: str(f, "note", where).trim(), kind: kind as TranscriptFlagKind });
  });
  return { text, flags: flags.slice(0, MAX_TRANSCRIPT_FLAGS) };
}

/**
 * The `recheck` result, checked after JSON.parse. Verdicts for positions that were not asked
 * about are ignored, the first verdict per position wins, and new errors with no text are dropped.
 */
export function parseRecheckResult(raw: unknown, positions: number[]): RecheckResult {
  if (!isObject(raw)) throw new Error("The model's recheck is not an object.");
  const asked = new Set(positions);
  const seen = new Set<number>();
  const verdicts: RecheckResult["verdicts"] = [];
  arr(raw, "verdicts", "recheck").forEach((v, i) => {
    const where = `verdict ${i + 1}`;
    if (!isObject(v)) throw new Error(`The model's ${where} is not an object.`);
    const position = field(v, "position", where);
    const verdict = str(v, "verdict", where);
    if (!(RECHECK_VERDICTS as readonly string[]).includes(verdict)) throw new Error(`The model's ${where} has an unknown verdict "${verdict}".`);
    if (typeof position !== "number" || !asked.has(position) || seen.has(position)) return;
    seen.add(position);
    verdicts.push({ position, verdict: verdict as RecheckVerdict });
  });
  const newErrors: RevisionNote[] = arr(raw, "newErrors", "recheck")
    .map((n, i) => {
      const where = `new error ${i + 1}`;
      if (!isObject(n)) throw new Error(`The model's ${where} is not an object.`);
      return { quote: str(n, "quote", where).trim(), note: str(n, "note", where).trim() };
    })
    .filter((n) => n.note);
  return { verdicts, newErrors };
}

// ==== Journal v2 (docs/plans/11-journal-v2.md, phase A) ==========================================

// ---- Anchoring with context ----------------------------------------------------------------------

/** Characters of context kept on each side of a note's quote. */
export const CONTEXT_CHARS = 16;

export interface ContextAnchor {
  start: number;
  end: number;
  /** Up to CONTEXT_CHARS characters before the quote. */
  prefix: string;
  /** Up to CONTEXT_CHARS characters after it. */
  suffix: string;
}

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** The context before `start`, never starting on the second half of a surrogate pair. */
function contextBefore(text: string, start: number): string {
  let from = Math.max(0, start - CONTEXT_CHARS);
  if (from > 0 && isLowSurrogate(text.charCodeAt(from))) from += 1;
  return text.slice(from, start);
}

/** The context after `end`, never ending on the first half of a surrogate pair. */
function contextAfter(text: string, end: number): string {
  let to = Math.min(text.length, end + CONTEXT_CHARS);
  if (to < text.length && isHighSurrogate(text.charCodeAt(to - 1))) to -= 1;
  return text.slice(end, to);
}

/**
 * Anchors a quote the way Hypothesis does: its offsets plus the text on either side, so it can
 * be found again if the offsets ever stop matching. Null when the quote is not in the text at
 * that occurrence.
 */
export function anchorWithContext(text: string, quote: string, occurrence: number): ContextAnchor | null {
  const start = findOccurrence(text, quote, occurrence);
  if (start === -1) return null;
  return anchorAt(text, start, start + quote.length);
}

/**
 * The same anchor from offsets (a selection on the page): null unless 0 ≤ start < end ≤ length.
 * A selection can start inside an overlapping repeat (the second "ああ" of "あああ"), which no
 * occurrence number reaches, so the page's notes anchor here rather than by occurrence.
 */
export function anchorAt(text: string, start: number, end: number): ContextAnchor | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) return null;
  return { start, end, prefix: contextBefore(text, start), suffix: contextAfter(text, end) };
}

function commonSuffixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function commonPrefixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

export interface FoundAnchor {
  start: number;
  end: number;
  /** False when the quote itself was not found and the span was recovered from the context. */
  exact: boolean;
}

/**
 * Finds a note again from its quote and context. Every occurrence of the quote is scored by
 * how much of the prefix and suffix still sits around it, and the best wins (the first on a
 * tie). When the quote is gone, the fuzzy fallback looks for the prefix followed closely by
 * the suffix and returns what lies between; null (an orphan) when that fails too.
 */
export function findByContext(text: string, quote: string, prefix = "", suffix = ""): FoundAnchor | null {
  if (quote) {
    let best: { at: number; score: number } | null = null;
    for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
      const score = commonSuffixLength(text.slice(Math.max(0, at - prefix.length), at), prefix) + commonPrefixLength(text.slice(at + quote.length), suffix);
      if (!best || score > best.score) best = { at, score };
    }
    if (best) return { start: best.at, end: best.at + quote.length, exact: true };
  }
  if (!prefix && !suffix) return null;
  const maxGap = Math.max(quote.length * 2, quote.length + 8);
  // Full context first, then the half nearest the quote (the far ends are likeliest to have changed).
  const tries: [string, string][] = [[prefix, suffix]];
  const half = (s: string, fromEnd: boolean) => (fromEnd ? s.slice(Math.floor(s.length / 2)) : s.slice(0, Math.ceil(s.length / 2)));
  if (prefix.length > 1 || suffix.length > 1) tries.push([half(prefix, true), half(suffix, false)]);
  for (const [pre, suf] of tries) {
    const starts: number[] = [];
    if (!pre) starts.push(0);
    else for (let at = text.indexOf(pre); at !== -1; at = text.indexOf(pre, at + 1)) starts.push(at + pre.length);
    for (const start of starts) {
      const end = suf ? text.indexOf(suf, start) : text.length;
      if (end === -1 || end - start > maxGap) continue;
      if (end > start) return { start, end, exact: false };
    }
  }
  return null;
}

// ---- Sentences -----------------------------------------------------------------------------------

export interface Sentence {
  text: string;
  start: number;
  end: number;
}

const TERMINATORS = new Set(["。", "！", "？", "!", "?"]);
const OPENERS = new Set(["「", "『", "（", "("]);
const CLOSERS = new Set(["」", "』", "）", ")"]);

/**
 * The text cut into sentences with their offsets: after 。！？ (and ASCII !?) plus any closing
 * brackets that follow, and at every line break. A terminator inside 「…」 does not end the
 * sentence, so 「はい。」と言いました。 stays whole. Whitespace at either end is left out.
 */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  const push = (s: number, e: number) => {
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e > s) out.push({ text: text.slice(s, e), start: s, end: e });
  };
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n") {
      push(start, i);
      start = i + 1;
      depth = 0;
      continue;
    }
    if (OPENERS.has(ch)) depth += 1;
    else if (CLOSERS.has(ch)) depth = Math.max(0, depth - 1);
    else if (TERMINATORS.has(ch) && depth === 0) {
      let j = i + 1;
      while (j < text.length && (TERMINATORS.has(text[j]) || CLOSERS.has(text[j]))) j++;
      push(start, j);
      start = j;
      i = j - 1;
    }
  }
  push(start, text.length);
  return out;
}

/** The sentence holding `offset`, or null when it falls between sentences. */
export function sentenceAt(text: string, offset: number): Sentence | null {
  return splitSentences(text).find((s) => offset >= s.start && offset < s.end) ?? null;
}

// ---- Per-note attempts -----------------------------------------------------------------------------

/** Longest attempt at one correction. */
export const MAX_ATTEMPT_CHARS = 200;

/** An attempt as stored: one line, trimmed. Empty is allowed (it means "delete the quote"). */
export function cleanAttempt(raw: string): string {
  return (raw ?? "").replace(/[\r\n]+/g, "").trim();
}

/** True when the attempt is the quote again (whitespace and width aside): nothing to check. */
export function isUnchangedAttempt(quote: string, attempt: string): boolean {
  return isUnchangedRevision(quote, attempt);
}

export interface AttemptSpan {
  start: number;
  end: number;
  attempt: string | null;
  outcome: CorrectionOutcome;
}

/**
 * `revised_text` derived from the per-note attempts (plan 11 decision 5): each attempt replaces
 * its correction's span in the original, left to right. Dismissed corrections and ones without
 * an attempt keep the original words; an attempt whose span overlaps one already applied is
 * skipped. Null when no correction carries an attempt.
 */
export function applyAttempts(original: string, corrections: AttemptSpan[]): string | null {
  const edits = corrections
    .filter((c) => c.attempt !== null && c.outcome !== "dismissed" && c.start >= 0 && c.end >= c.start && c.end <= original.length)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (edits.length === 0) return null;
  let out = "";
  let cursor = 0;
  for (const e of edits) {
    if (e.start < cursor) continue;
    out += original.slice(cursor, e.start) + (e.attempt ?? "");
    cursor = e.end;
  }
  return out + original.slice(cursor);
}

/** The sentence around a correction with his attempt in place of the quote, for the recheck prompt. */
export function attemptInContext(original: string, c: { start: number; end: number }, attempt: string): { before: string; after: string } {
  const sentence = sentenceAt(original, c.start) ?? { start: 0, end: original.length };
  const from = Math.min(sentence.start, c.start);
  const to = Math.max(sentence.end, c.end);
  const before = original.slice(from, to);
  const after = original.slice(from, c.start) + attempt + original.slice(c.end, to);
  return { before, after };
}

// ---- Status (v2) -----------------------------------------------------------------------------------

/** Every correction that is not dismissed has an outcome other than `open` (vacuously true for none). */
export function allSettled(corrections: { outcome: CorrectionOutcome }[]): boolean {
  return corrections.every((c) => c.outcome !== "open");
}

/**
 * The v2 status rule: an entry in `hints` becomes `revealed` once every correction is settled
 * (self-fixed, revealed or dismissed), note by note or all at once. Any other status is kept.
 */
export function statusAfterSettling(status: JournalStatus, corrections: { outcome: CorrectionOutcome }[]): JournalStatus {
  return status === "hints" && allSettled(corrections) ? "revealed" : status;
}

/** The status a fresh review lands in: `hints`, or straight to `revealed` when there is nothing to find. */
export function statusAfterReview(correctionCount: number): JournalStatus {
  return correctionCount === 0 ? "revealed" : "hints";
}

/** A per-note attempt, check or reveal needs the entry in `hints` and the correction still open. */
export function canWorkOnCorrection(status: JournalStatus, outcome: CorrectionOutcome): boolean {
  return status === "hints" && outcome === "open";
}

/** "Not a mistake" (and its undo) on a settled correction, while the entry is not closed. */
export function canDismissCorrection(status: JournalStatus, outcome: CorrectionOutcome): boolean {
  return (status === "hints" || status === "revealed") && outcome !== "open";
}

export function isConfidence(v: unknown): v is CorrectionConfidence {
  return v === "sure" || v === "unsure";
}

// ---- Praise ----------------------------------------------------------------------------------------

export interface AnchoredPraise extends ContextAnchor {
  quote: string;
  note: string;
  tags: ExtractedTag[];
  /** Index in the review's usedWell list, so resolved tags can be matched back. */
  source: number;
}

/**
 * The review's used-well notes, anchored in the frozen text like corrections: the ones whose
 * quote is not found are dropped and counted (apart from dropped corrections), repeats of the
 * same span are dropped, and the rest are ordered by where they start.
 */
export function preparePraise(text: string, usedWell: ReviewUsedWell[]): { praise: AnchoredPraise[]; dropped: number } {
  const praise: AnchoredPraise[] = [];
  let dropped = 0;
  for (const [source, u] of usedWell.slice(0, MAX_USED_WELL).entries()) {
    const anchor = anchorWithContext(text, u.quote, u.occurrence);
    if (!anchor) {
      dropped += 1;
      continue;
    }
    if (praise.some((p) => p.start === anchor.start && p.end === anchor.end)) continue;
    praise.push({ ...anchor, quote: u.quote, note: u.note, tags: u.tags, source });
  }
  praise.sort((a, b) => a.start - b.start || a.end - b.end);
  return { praise, dropped };
}

// ---- Dates for the page ------------------------------------------------------------------------------

/** Today's entry date (YYYY-MM-DD) in the learner's zone. */
export function todayEntryDate(now: Date = new Date(), timeZone: string = FEED_TIME_ZONE): string {
  return entryDateFor(now, timeZone);
}

const TRADITIONAL_MONTHS = ["睦月", "如月", "弥生", "卯月", "皐月", "水無月", "文月", "葉月", "長月", "神無月", "霜月", "師走"];
const JA_WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 睦月 … 師走 for 1 … 12; empty string outside that. */
export function traditionalMonthName(month: number): string {
  return TRADITIONAL_MONTHS[month - 1] ?? "";
}

/** 水曜日 (long) or 水 (short) for a YYYY-MM-DD. */
export function japaneseWeekday(day: string, form: "long" | "short" = "long"): string {
  const w = JA_WEEKDAYS[new Date(`${day}T12:00:00.000Z`).getUTCDay()];
  return form === "long" ? `${w}曜日` : w;
}

/** The Hobonichi header's pieces for a YYYY-MM-DD. */
export interface PageDate {
  /** 12月31日 */
  monthDay: string;
  /** 木曜日 */
  weekday: string;
  /** 木 */
  weekdayShort: string;
  /** 2026年 */
  year: string;
  /** 師走 */
  traditional: string;
  /** Dec 31 */
  english: string;
  day: number;
  /** 0 = Sunday … 6 = Saturday */
  weekdayIndex: number;
}

export function pageDate(day: string): PageDate {
  const [y, m, d] = day.split("-").map(Number);
  const weekdayIndex = new Date(`${day}T12:00:00.000Z`).getUTCDay();
  return {
    monthDay: `${m}月${d}日`,
    weekday: `${JA_WEEKDAYS[weekdayIndex]}曜日`,
    weekdayShort: JA_WEEKDAYS[weekdayIndex],
    year: `${y}年`,
    traditional: traditionalMonthName(m),
    english: `${EN_MONTHS[m - 1]} ${d}`,
    day: d,
    weekdayIndex,
  };
}

/** "2026年12月 · 師走" (withYear) or "12月 · 師走" for a "2026-12" month key. */
export function jaMonthLabel(key: string, withYear = true): string {
  const [y, m] = key.split("-").map(Number);
  return `${withYear ? `${y}年` : ""}${m}月 · ${traditionalMonthName(m)}`;
}

/** YYYY-MM-DD moved by `n` days (negative goes back). */
export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (YYYY-MM-DD each). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00.000Z`) - Date.parse(`${from}T12:00:00.000Z`)) / 86_400_000);
}

/** "2026-12" moved by `n` months. */
export function shiftMonth(key: string, n: number): string {
  const [y, m] = key.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** A "YYYY-MM" month key, or null. */
export function parseMonthKey(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return null;
  return raw;
}

/**
 * The mini calendar's grid for a month: weeks from Monday to Sunday (the Hobonichi week), each
 * cell a YYYY-MM-DD or null for the days outside the month.
 */
export function calendarWeeks(key: string): (string | null)[][] {
  const [y, m] = key.split("-").map(Number);
  const first = `${key}-01`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(`${first}T12:00:00.000Z`).getUTCDay() + 6) % 7; // Monday = 0
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) cells.push(`${key}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

// ---- Resurfacing ("30日前のあなた") ---------------------------------------------------------------

/** The days the foot line looks at first, in order: 30 days back, then 7. After them, the oldest entry. */
export function resurfaceDays(today: string): string[] {
  return [shiftDay(today, -30), shiftDay(today, -7)];
}

/** "30日前のあなた" */
export function daysAgoLabel(n: number): string {
  return `${n}日前のあなた`;
}

/** The sentence the foot line shows: the first of at least a few characters, clipped. Null when none. */
export function resurfaceSentence(text: string, max = 60): string | null {
  const s = splitSentences(text).find((x) => [...x.text].length >= 4) ?? splitSentences(text)[0];
  if (!s) return null;
  const chars = [...s.text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : s.text;
}

// ---- The rail ------------------------------------------------------------------------------------------

/** Entries per rail page. */
export const RAIL_PAGE_SIZE = 30;
/** Longest search string. */
export const MAX_SEARCH_CHARS = 100;

export interface RailCursor {
  entryDate: string;
  createdAt: string;
  id: string;
}

/** The rail's keyset cursor: the last row of a page (newest first by entry_date, created_at, id). */
export function encodeRailCursor(c: { entryDate: string; createdAt: Date | string; id: string }): string {
  const createdAt = c.createdAt instanceof Date ? c.createdAt.toISOString() : c.createdAt;
  return `${c.entryDate}_${createdAt}_${c.id}`;
}

export function decodeRailCursor(raw: unknown): RailCursor | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)_([0-9a-f-]{36})$/i.exec(raw);
  if (!m || Number.isNaN(Date.parse(m[2]))) return null;
  return { entryDate: m[1], createdAt: m[2], id: m[3] };
}

/** The search box's text, trimmed and capped; null when empty. */
export function cleanSearch(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const q = raw.trim().slice(0, MAX_SEARCH_CHARS);
  return q || null;
}

/** An ILIKE pattern that matches `q` literally anywhere (`%`, `_` and `\` escaped). */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

export interface RailCounts {
  /** Corrections that are not dismissed (朱). */
  corrections: number;
  /** Praise notes (花丸). */
  praise: number;
  /** Self-fixed corrections (直せた). */
  selfFixed: number;
}

/** 朱 3 · 花丸 1 · 直せた 1 pieces; `clean` (間違いなし) when a reviewed entry has no corrections. */
export function railMarks(status: JournalStatus, counts: RailCounts): { shu: number; hanamaru: number; fixed: number; clean: boolean; reviewed: boolean } {
  const reviewed = status === "hints" || status === "revealed" || status === "closed";
  return { shu: counts.corrections, hanamaru: counts.praise, fixed: counts.selfFixed, clean: reviewed && counts.corrections === 0, reviewed };
}

/** Month groups from two pages joined, merging the seam when both sides are the same month. */
export function mergeMonthGroups<T>(a: MonthGroup<T>[], b: MonthGroup<T>[]): MonthGroup<T>[] {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const last = a[a.length - 1];
  const [first, ...rest] = b;
  if (last.key !== first.key) return [...a, ...b];
  return [...a.slice(0, -1), { ...last, entries: [...last.entries, ...first.entries] }, ...rest];
}

// ---- Margin notes for the page ------------------------------------------------------------------------

const CATEGORY_JA: Record<string, string> = {
  particle: "助詞",
  conjugation: "活用",
  "word-choice": "言葉選び",
  "word-order": "語順",
  "missing-word": "抜け",
  "extra-word": "余計な言葉",
  kanji: "漢字",
  "kana-spelling": "かな",
  register: "丁寧さ",
  gap: "言えなかったこと",
  "kanji-recall": "思い出せない漢字",
  other: "その他",
};

/** "活用 · conjugation"; an open-vocabulary category shows its English alone. */
export function categoryLabelJa(category: string): string {
  const ja = CATEGORY_JA[category];
  return ja ? `${ja} · ${categoryLabel(category)}` : categoryLabel(category);
}

/** The fix side of a correction: only ever sent to the page once the correction is settled. */
export interface CorrectionReveal {
  fix: string;
  fixReading: string | null;
  explanation: string;
  tags: { text: string; linked: boolean }[];
  queueable: boolean;
}

/** A correction as the page's margin gets it. `reveal` is null while it is open: no fix leaks into a hint. */
export interface MarginCorrection {
  kind: "correction";
  id: string;
  position: number;
  quote: string;
  start: number;
  end: number;
  severity: JournalSeverity;
  category: string;
  categoryLabel: string;
  hint: string;
  outcome: CorrectionOutcome;
  attempt: string | null;
  confidence: CorrectionConfidence | null;
  reveal: CorrectionReveal | null;
}

/** A praise note (花丸) as the page gets it; start/end null for an orphan. */
export interface MarginPraise {
  kind: "praise";
  id: string;
  quote: string;
  start: number | null;
  end: number | null;
  body: string;
  tags: { text: string; linked: boolean }[];
}

/** His own note or question on a span (phase B); start/end null for an orphan. */
export interface MarginSelfNote {
  kind: "note" | "question";
  id: string;
  quote: string;
  start: number | null;
  end: number | null;
  /** The note's text, or the question he asked. */
  body: string;
  /** The tutor's one-shot answer to a question; null until it comes back (or when the call failed). */
  answer: string | null;
  resolved: boolean;
}

/**
 * An answer saved back from the tutor ("Save as note", phase C): author `tutor`, anchored to
 * the thread's selection when there was one, else unanchored (start/end null) and listed at
 * the end of the margin under "From the tutor". `threadId` opens the thread it came from.
 */
export interface MarginTutorNote {
  kind: "tutor";
  id: string;
  quote: string;
  start: number | null;
  end: number | null;
  body: string;
  threadId: string | null;
  resolved: boolean;
}

export type MarginNote = MarginCorrection | MarginPraise | MarginSelfNote | MarginTutorNote;

/** A note that resolves rather than settles: his own, or one saved from the tutor. */
export type MarginResolvable = MarginSelfNote | MarginTutorNote;

/** His own note or question (the discriminant is itself a union, so `kind ===` checks alone do not narrow). */
export function isSelfNote(n: MarginNote): n is MarginSelfNote {
  return n.kind === "note" || n.kind === "question";
}

const chipsOf = (tags: QuestionTag[] | null | undefined) => (tags ?? []).map((t) => ({ text: t.text, linked: !!t.itemId }));

/** Picks the page's fields by name, so a new column never leaks, and the fix only once settled. */
export function toMarginCorrection(c: {
  id: string;
  position: number;
  quote: string;
  start: number;
  end: number;
  severity: JournalSeverity;
  category: string;
  hint: string;
  outcome: CorrectionOutcome;
  attempt: string | null;
  confidence: CorrectionConfidence | null;
  fix: string;
  fixReading: string | null;
  explanation: string;
  tags: QuestionTag[];
}): MarginCorrection {
  return {
    kind: "correction",
    id: c.id,
    position: c.position,
    quote: c.quote,
    start: c.start,
    end: c.end,
    severity: c.severity,
    category: c.category,
    categoryLabel: categoryLabelJa(c.category),
    hint: c.hint,
    outcome: c.outcome,
    attempt: c.attempt,
    confidence: c.confidence,
    reveal:
      c.outcome === "open"
        ? null
        : { fix: c.fix, fixReading: c.fixReading, explanation: c.explanation, tags: chipsOf(c.tags), queueable: isQueueable(c) },
  };
}

/**
 * A stored note's span in the (frozen) text: its offsets when they still hold its quote, else
 * found again from quote + context, else null (shown as an orphan at the end).
 */
export function resolveNoteAnchor(
  text: string,
  n: { quote: string; prefix: string; suffix: string; start: number | null; end: number | null },
): { start: number; end: number } | null {
  if (n.start !== null && n.end !== null && n.end > n.start && text.slice(n.start, n.end) === n.quote) return { start: n.start, end: n.end };
  const found = findByContext(text, n.quote, n.prefix, n.suffix);
  return found ? { start: found.start, end: found.end } : null;
}

export function toMarginPraise(
  text: string,
  n: { id: string; quote: string; prefix: string; suffix: string; start: number | null; end: number | null; body: string; tags: QuestionTag[] },
): MarginPraise {
  const at = resolveNoteAnchor(text, n);
  return { kind: "praise", id: n.id, quote: n.quote, start: at?.start ?? null, end: at?.end ?? null, body: n.body, tags: chipsOf(n.tags) };
}

export function toMarginSelfNote(
  text: string,
  n: { id: string; kind: "note" | "question"; quote: string; prefix: string; suffix: string; start: number | null; end: number | null; body: string; answer: string | null; resolvedAt: Date | null },
): MarginSelfNote {
  const at = resolveNoteAnchor(text, n);
  return { kind: n.kind, id: n.id, quote: n.quote, start: at?.start ?? null, end: at?.end ?? null, body: n.body, answer: n.answer, resolved: n.resolvedAt !== null };
}

/** A tutor note as the page gets it; a quote-less note (saved without a selection) is unanchored. */
export function toMarginTutorNote(
  text: string,
  n: { id: string; quote: string; prefix: string; suffix: string; start: number | null; end: number | null; body: string; threadId: string | null; resolvedAt: Date | null },
): MarginTutorNote {
  const at = n.quote ? resolveNoteAnchor(text, n) : null;
  return { kind: "tutor", id: n.id, quote: n.quote, start: at?.start ?? null, end: at?.end ?? null, body: n.body, threadId: n.threadId, resolved: n.resolvedAt !== null };
}

/** Reading order: by where the span starts (orphans last); on a tie corrections, then praise, his own notes, the tutor's. */
export function orderMarginNotes(notes: MarginNote[]): MarginNote[] {
  const key = (n: MarginNote) => (n.start === null ? Number.MAX_SAFE_INTEGER : n.start);
  const kind = { correction: 0, praise: 1, note: 2, question: 2, tutor: 3 } as const;
  return [...notes].sort((a, b) => key(a) - key(b) || kind[a.kind] - kind[b.kind]);
}

export interface MarkSpan {
  id: string;
  start: number;
  end: number;
  /** `note` is his own note or question: a soft indigo tint. */
  mark: "error" | "unnatural" | "praise" | "note";
}

export interface MarkSegment {
  text: string;
  start: number;
  end: number;
  /** Notes covering this stretch, corrections first; empty for plain text. */
  ids: string[];
  /** The strongest mark among them (error > unnatural > praise > note), or null for plain text. */
  mark: MarkSpan["mark"] | null;
  /** True when one of his own notes covers this stretch too (the tint shows under any underline). */
  noted: boolean;
}

/** The text cut at every note boundary (corrections, praise, his notes), each piece with its strongest mark. */
export function markSegments(text: string, spans: MarkSpan[]): MarkSegment[] {
  const rank = { error: 0, unnatural: 1, praise: 2, note: 3 } as const;
  const sorted = [...spans].sort((a, b) => rank[a.mark] - rank[b.mark]);
  // segmentText only knows two severities; carry the mark through the id order instead.
  const byId = new Map(sorted.map((s) => [s.id, s]));
  return segmentText(
    text,
    sorted.map((s) => ({ id: s.id, start: s.start, end: s.end, severity: s.mark === "error" ? "error" : "unnatural" })),
  ).map((seg) => {
    const ids = [...seg.ids].sort((a, b) => rank[byId.get(a)!.mark] - rank[byId.get(b)!.mark]);
    return {
      text: seg.text,
      start: seg.start,
      end: seg.end,
      ids,
      mark: ids.length === 0 ? null : byId.get(ids[0])!.mark,
      noted: ids.some((id) => byId.get(id)!.mark === "note"),
    };
  });
}

/** The page's count line pieces: 朱 (corrections not dismissed), 花丸 (praise), 直せた (self-fixed). */
export function pageCounts(corrections: { outcome: CorrectionOutcome; severity: JournalSeverity }[], praise: number): { shu: number; hanamaru: number; fixed: number } {
  const c = countCorrections(corrections);
  return { shu: c.total, hanamaru: praise, fixed: c.selfFixed };
}

// ---- Per-note recheck prompt -------------------------------------------------------------------------

export interface RecheckNote {
  position: number;
  quote: string;
  start: number;
  end: number;
  fix: string;
  explanation: string;
  attempt: string;
}

/**
 * The user message for a per-note `recheck`: each correction with his attempt and its sentence
 * before and after the attempt. `revised` (the whole entry with every attempt applied) is sent
 * only on the check that settles the last open correction, which is when the model is asked for
 * errors the attempts introduced.
 */
export function recheckUserMessage(original: string, notes: RecheckNote[], revised: string | null): string {
  const list = notes
    .map((n) => {
      const ctx = attemptInContext(original, n, n.attempt);
      return [
        `${n.position}. "${n.quote}" → ${n.fix ? `"${n.fix}"` : "(delete)"}. ${n.explanation}`,
        `   his attempt: ${n.attempt ? `"${n.attempt}"` : "(he deleted the words)"}`,
        `   sentence before: ${ctx.before}`,
        `   sentence with his attempt: ${ctx.after}`,
      ].join("\n");
    })
    .join("\n");
  return [
    `<original>\n${original}\n</original>`,
    `<corrections>\n${list}\n</corrections>`,
    ...(revised !== null ? [`<revised>\n${revised}\n</revised>`] : []),
  ].join("\n\n");
}

// ==== Journal v2 (docs/plans/11-journal-v2.md, phase B): highlight and ask ======================

/** Longest selection the toolbar acts on (characters): a sentence or two, not the entry. */
export const MAX_SELECTION_CHARS = 400;
/** Longest selection still offered as a word to queue. */
export const MAX_WORD_CHARS = 12;
/** Longest note body and question he can type. */
export const MAX_NOTE_CHARS = 2000;
export const MAX_QUESTION_CHARS = 500;

export interface TextSelection {
  start: number;
  end: number;
  quote: string;
}

/**
 * A selection on the page as offsets into the text: ordered, clamped, whitespace trimmed off
 * both ends (line breaks and the ideographic space too). Null when nothing is left or it is
 * longer than MAX_SELECTION_CHARS.
 */
export function cleanSelection(text: string, a: number, b: number): TextSelection | null {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  let start = Math.max(0, Math.min(Math.trunc(Math.min(a, b)), text.length));
  let end = Math.max(0, Math.min(Math.trunc(Math.max(a, b)), text.length));
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  // Never split a surrogate pair at either end.
  if (start > 0 && start < text.length && isLowSurrogate(text.charCodeAt(start))) start -= 1;
  if (end < text.length && end > 0 && isHighSurrogate(text.charCodeAt(end - 1))) end += 1;
  if (end <= start || end - start > MAX_SELECTION_CHARS) return null;
  return { start, end, quote: text.slice(start, end) };
}

const SENTENCE_PUNCTUATION = /[。、，,．.！？!?「」『』（）()［］[\]…・:：;；"'“”‘’]/;

/** A word-sized selection (offered as "Queue word"): at most MAX_WORD_CHARS, no spaces or sentence punctuation. */
export function isWordSelection(quote: string): boolean {
  const chars = [...quote];
  return chars.length > 0 && chars.length <= MAX_WORD_CHARS && !/\s/.test(quote) && !SENTENCE_PUNCTUATION.test(quote);
}

/**
 * The sentence holding a selection, for a card or a queued word's context: every sentence the
 * selection touches, joined as they stand in the text. The quote itself when it touches none
 * (it cannot: a cleaned selection is never only whitespace).
 */
export function selectionSentence(text: string, start: number, end: number): Sentence {
  const touched = splitSentences(text).filter((s) => s.start < end && s.end > start);
  if (touched.length === 0) return { text: text.slice(start, end), start, end };
  const from = touched[0].start;
  const to = touched[touched.length - 1].end;
  return { text: text.slice(from, to), start: from, end: to };
}

/** A note body or question as stored: line endings normalised, trimmed. */
export function cleanNoteText(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
}

/** What the one-shot "Ask" call is told about the entry. Fixes only for corrections he has settled. */
export interface QuestionContext {
  entryDate: string;
  status: JournalStatus;
  text: string;
  intent: string | null;
  natural: string | null;
  corrections: { quote: string; category: string; hint: string; outcome: CorrectionOutcome; fix: string; explanation: string }[];
  notes: { kind: JournalNoteKind; quote: string; body: string }[];
  selection: { quote: string; sentence: string };
  question: string;
}

/**
 * The user message for `answerQuestion`: the entry, what the review said (an open correction
 * as its hint only, so the answer cannot give a fix away before he asks for it), his other
 * notes, then the selected span with its sentence, and his question last.
 */
export function questionUserMessage(c: QuestionContext): string {
  const lines: string[] = [`<entry date="${c.entryDate}" status="${c.status}">`, c.text, "</entry>"];
  if (c.intent?.trim()) lines.push("", "<intent>", c.intent.trim(), "</intent>");
  if (c.corrections.length > 0) {
    lines.push("", "<corrections>");
    for (const k of c.corrections) {
      if (k.outcome === "open") lines.push(`- 「${k.quote}」 (${k.category}), not yet revealed to him. Hint: ${k.hint}`);
      else if (k.outcome === "dismissed") lines.push(`- 「${k.quote}」 (${k.category}), set aside by him as not a mistake.`);
      else lines.push(`- 「${k.quote}」 → 「${k.fix}」 (${k.category}, ${k.outcome}). ${k.explanation}`);
    }
    lines.push("</corrections>");
  }
  if (c.natural && c.status !== "hints") lines.push("", "<natural-version>", c.natural, "</natural-version>");
  const others = c.notes.filter((n) => n.body.trim());
  if (others.length > 0) {
    lines.push("", "<margin-notes>");
    for (const n of others) lines.push(`- ${n.kind}${n.quote ? ` on 「${n.quote}」` : ""}: ${n.body.trim()}`);
    lines.push("</margin-notes>");
  }
  lines.push("", "<selection>", `quote: ${c.selection.quote}`, `sentence: ${c.selection.sentence}`, "</selection>");
  lines.push("", "<question>", c.question.trim(), "</question>");
  return lines.join("\n");
}

// ==== Journal v2 (docs/plans/11-journal-v2.md, phase C): the tutor beside the page ==============

/** Longest tutor answer saved back as a margin note. */
export const MAX_TUTOR_NOTE_CHARS = 4000;

/**
 * The hidden line sent with the first message when the tutor is opened from a margin note
 * (聞く): which note it is, so the tutor builds on it instead of explaining it from scratch.
 * The fix is named only once the page itself shows it (revealed or self-fixed); an open
 * correction gives its hint, and the tutor is told the fix is not revealed yet.
 */
export function tutorAboutLine(note: MarginCorrection | MarginPraise): string {
  if (note.kind === "praise") {
    return `The learner opened the tutor from the 花丸 (praise) on 「${note.quote}」${note.body ? `: ${note.body}` : "."}`;
  }
  const head = `The learner opened the tutor from the correction on 「${note.quote}」 (chars ${note.start}–${note.end}), category ${note.category} (${note.categoryLabel}), ${note.severity}`;
  if (note.outcome === "open") {
    const tried = note.attempt && note.attempt !== note.quote ? ` Their current try: 「${note.attempt}」.` : "";
    return `${head}. The fix is not revealed yet; the hint they see: ${note.hint}.${tried}`;
  }
  if (note.outcome === "dismissed") return `${head}. They set it aside as not a mistake.`;
  const fix = note.reveal ? (note.reveal.fix === "" ? "(delete it)" : `「${note.reveal.fix}」`) : "(not shown)";
  const tried = note.attempt !== null ? ` Their try was 「${note.attempt || "(deleted)"}」${note.outcome === "self-fixed" ? ", which fixed it" : ""}.` : "";
  return `${head}. Revealed: the fix is ${fix}.${tried}`;
}

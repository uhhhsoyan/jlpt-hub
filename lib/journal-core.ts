import { FEED_TIME_ZONE } from "./study-feed.ts";
import {
  JOURNAL_SEVERITIES,
  RECHECK_VERDICTS,
  TRANSCRIPT_FLAG_KINDS,
  type CorrectionOutcome,
  type ExtractedTag,
  type ItemKind,
  type JournalMedium,
  type JournalSeverity,
  type JournalStatus,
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
): JournalEvidenceRow[] {
  const rows: JournalEvidenceRow[] = [];
  const base = { source: "journal" as const, kind: "exposure" as const, occurredAt: entry.takenAt };
  for (const c of corrections) {
    if (c.outcome === "dismissed") continue;
    for (const itemId of resolvedItemIds(c.tags)) {
      rows.push({ ...base, itemId, correct: false, meta: { entryId: entry.id, correctionId: c.id, production: true } });
    }
  }
  for (const u of entry.usedWell ?? []) {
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
      return { quote: str(u, "quote", where).trim(), note: str(u, "note", where).trim(), tags: tagsOf(arr(u, "tags", where)) };
    })
    .filter((u) => u.quote || u.note)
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

import type { OutputCardOrigin } from "./types.ts";

/**
 * Pure helpers for output cards (no DB, no path aliases) so they unit-test under plain
 * `node --test`; lib/output-cards.ts re-exports them next to the DB functions.
 *
 * docs/plans/10-journal.md, phase 3 and "Recommended extras → 4": a card's front is an English
 * prompt and a hint, its back the Japanese and its reading. The first feeder is the journal:
 * a correction becomes the corrected sentence it sits in.
 */

// ---- The corrected sentence of a journal correction ----------------------------------------

/** Characters that end a sentence; a newline ends one too. */
const TERMINATORS = new Set(["。", "！", "？"]);

/** A span of the text, [start, end) in JavaScript string indices, as journal_corrections stores them. */
export interface TextRange {
  start: number;
  end: number;
}

/**
 * The text split into sentences: each range ends just after its terminator (。！？) or just
 * before a newline (the newline belongs to no sentence). Empty ranges are dropped.
 */
export function sentenceRanges(text: string): TextRange[] {
  const out: TextRange[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") {
      if (i > start) out.push({ start, end: i });
      start = i + 1;
    } else if (TERMINATORS.has(ch)) {
      // Runs like ！？ or 。」 stay with the sentence they close.
      let end = i + 1;
      while (end < text.length && (TERMINATORS.has(text[end]) || text[end] === "」" || text[end] === "』" || text[end] === "）")) end++;
      out.push({ start, end });
      start = end;
      i = end - 1;
    }
  }
  if (text.length > start) out.push({ start, end: text.length });
  return out;
}

/** What a card needs of a stored correction. */
export interface CardCorrection {
  id: string;
  start: number;
  end: number;
  fix: string;
  outcome: string;
}

export interface CardSentence {
  /** The sentence with its corrections applied, trimmed. */
  japanese: string;
  /** true when the correction crossed a sentence boundary, so the whole text was used. */
  wholeText: boolean;
}

/**
 * Applies the corrections that lie wholly inside `range` (dismissed ones never), right to
 * left so earlier offsets stay valid. The target always applies; another correction that
 * overlaps one already taken is skipped rather than mangling the text.
 */
function applyInRange(text: string, range: TextRange, corrections: CardCorrection[], targetId: string): string {
  const inside = corrections.filter(
    (c) => c.outcome !== "dismissed" && c.start >= range.start && c.end <= range.end && c.end >= c.start,
  );
  const ordered = [...inside.filter((c) => c.id === targetId), ...inside.filter((c) => c.id !== targetId).sort((a, b) => a.start - b.start)];
  const taken: CardCorrection[] = [];
  for (const c of ordered) {
    if (taken.some((t) => c.start < t.end && t.start < c.end)) continue;
    taken.push(c);
  }
  taken.sort((a, b) => b.start - a.start);
  let out = text.slice(range.start, range.end);
  for (const c of taken) {
    const s = c.start - range.start;
    const e = c.end - range.start;
    out = out.slice(0, s) + c.fix + out.slice(e);
  }
  return out;
}

/**
 * The Japanese for a card made from one correction: the sentence of `text` (the entry's
 * original_text) that holds the correction, with every non-dismissed correction inside that
 * sentence applied. A correction that crosses a sentence boundary falls back to the whole
 * text, every non-dismissed correction applied. Null when the target is missing, dismissed,
 * or its offsets do not fit the text.
 */
export function correctedSentence(text: string, corrections: CardCorrection[], targetId: string): CardSentence | null {
  const target = corrections.find((c) => c.id === targetId);
  if (!target || target.outcome === "dismissed") return null;
  if (target.start < 0 || target.end > text.length || target.end < target.start) return null;
  const sentence = sentenceRanges(text).find((r) => target.start >= r.start && target.end <= r.end);
  if (sentence) {
    return { japanese: applyInRange(text, sentence, corrections, targetId).trim(), wholeText: false };
  }
  return { japanese: applyInRange(text, { start: 0, end: text.length }, corrections, targetId).trim(), wholeText: true };
}

// ---- Card fields -----------------------------------------------------------------------------

export interface CardFields {
  japanese: string;
  reading: string;
  promptEn: string;
  hint: string | null;
}

export const MAX_CARD_JAPANESE = 2000;
export const MAX_CARD_READING = 4000;
export const MAX_CARD_PROMPT = 2000;
export const MAX_CARD_HINT = 300;

/**
 * Cleans what the form sent (trim, CRLF → LF, blank hint → null) and checks it: Japanese,
 * reading and prompt are required, each under its cap. Returns the fields or a message.
 */
export function cleanCardFields(raw: { japanese?: unknown; reading?: unknown; promptEn?: unknown; hint?: unknown }): CardFields | string {
  const str = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "");
  const japanese = str(raw.japanese);
  const reading = str(raw.reading);
  const promptEn = str(raw.promptEn);
  const hint = str(raw.hint) || null;
  if (!japanese) return "The Japanese is empty.";
  if (!reading) return "Add the reading (all kana).";
  if (!promptEn) return "Add the English prompt.";
  if (japanese.length > MAX_CARD_JAPANESE) return `Keep the Japanese under ${MAX_CARD_JAPANESE} characters.`;
  if (reading.length > MAX_CARD_READING) return `Keep the reading under ${MAX_CARD_READING} characters.`;
  if (promptEn.length > MAX_CARD_PROMPT) return `Keep the prompt under ${MAX_CARD_PROMPT} characters.`;
  if (hint && hint.length > MAX_CARD_HINT) return `Keep the hint under ${MAX_CARD_HINT} characters.`;
  return { japanese, reading, promptEn, hint };
}

/** The `cardify` call's validated result. */
export interface CardifyResult {
  reading: string;
  promptEn: string;
  hint: string;
}

/** Validates the model's JSON for `cardify`: three strings, trimmed. Throws on anything else. */
export function parseCardifyResult(raw: unknown): CardifyResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("The model returned no card.");
  const r = raw as Record<string, unknown>;
  for (const key of ["reading", "promptEn", "hint"] as const) {
    if (typeof r[key] !== "string") throw new Error(`The model's card has no ${key}.`);
  }
  const reading = (r.reading as string).trim();
  const promptEn = (r.promptEn as string).trim();
  if (!reading || !promptEn) throw new Error("The model returned an empty reading or prompt.");
  return { reading, promptEn, hint: (r.hint as string).trim() };
}

// ---- Anki export ---------------------------------------------------------------------------

export interface OutputCardTsvRow {
  origin: OutputCardOrigin;
  promptEn: string;
  hint: string | null;
  japanese: string;
  reading: string;
}

/**
 * One field of the TSV. The file is imported with html:true, so the text is escaped (the
 * `<br>` between lines is the only markup) and tabs and newlines are flattened so each row
 * stays one line. A double quote is escaped too: Anki reads a field that starts with one
 * as quoted.
 */
function cell(s: string): string {
  return s
    .replace(/[\t\r\n]+/g, " ")
    .trim()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Anki import file with the `#` header lines Anki 2.1.55+ reads (as lib/vocab-queue-core.ts
 * toAnkiTsv): columns Front, Back, Tags. Front is the English prompt, then the hint on a
 * second line when there is one; Back is the Japanese, then its reading.
 */
export function toOutputCardTsv(rows: OutputCardTsvRow[]): string {
  const lines = ["#separator:tab", "#html:true", "#columns:Front\tBack\tTags", "#tags column:3"];
  for (const r of rows) {
    const hint = r.hint?.trim();
    const front = hint ? `${cell(r.promptEn)}<br>${cell(hint)}` : cell(r.promptEn);
    const reading = r.reading.trim();
    const back = reading ? `${cell(r.japanese)}<br>${cell(reading)}` : cell(r.japanese);
    lines.push([front, back, `jlpt-hub output ${r.origin}`].join("\t"));
  }
  return lines.join("\n") + "\n";
}

export function outputCardsExportFilename(status: string, date = new Date()): string {
  return `jlpt-hub-output-cards-${status}-${date.toISOString().slice(0, 10)}.tsv`;
}

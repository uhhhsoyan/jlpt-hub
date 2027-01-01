"use server";

import { revalidatePath } from "next/cache";
import { requireActionSession } from "@/lib/auth";
import { DEFAULT_MODEL } from "@/lib/models";
import { getThread } from "@/lib/chat";
import { logInsight } from "@/lib/ledger";
import { cleanCardFields } from "@/lib/output-cards-core";
import { createOutputCard } from "@/lib/output-cards";
import {
  addSelfNote,
  addTutorNote,
  applyChecks,
  autosaveDraft as storeAutosave,
  closeEntry,
  createHandwrittenDraft,
  deleteEntry,
  ensureTodayDraft,
  getCorrection,
  getEntry,
  getEntryPage,
  getEntryRow,
  getNote,
  listRail,
  monthCalendar as loadMonthCalendar,
  revealAll as storeRevealAll,
  revealCorrection as storeRevealCorrection,
  saveAttempt,
  saveTranscriptEdit,
  setCorrectionOutcome,
  setNoteAnswer,
  setNoteBody,
  setNoteResolved,
  storeReview,
  storeTranscript,
  type AutosaveOutcome,
  type CalendarMonth,
  type DraftInput,
  type RailPage,
} from "@/lib/journal";
import {
  anchorAt,
  applyAttempts,
  assertTransition,
  canDismissCorrection,
  canTranscribe,
  canWorkOnCorrection,
  circledWords,
  cleanAttempt,
  cleanNoteText,
  cleanSelection,
  cleanSearch,
  decodeRailCursor,
  isConfidence,
  isQueueable,
  isUnchangedAttempt,
  isWordSelection,
  MAX_ATTEMPT_CHARS,
  MAX_ENTRY_CHARS,
  MAX_INTENT_CHARS,
  MAX_NOTE_CHARS,
  MAX_QUESTION_CHARS,
  MAX_TUTOR_NOTE_CHARS,
  parseMonthKey,
  prepareCorrections,
  preparePraise,
  recheckOutcomes,
  resolveNoteAnchor,
  selectionSentence,
  type TextSelection,
} from "@/lib/journal-core";
import type { CorrectionConfidence, JournalStatus } from "@/lib/types";
import { answerQuestion, recheck, review, reviewPromptVersion, transcribe, type ReviewOptions } from "@/lib/journal-feedback";
import { loadImageAsBase64 } from "@/lib/image-fetch";
import { resolveTags } from "@/lib/resolve-items";
import { deleteStoredFiles } from "@/lib/storage";
import { validateUploadSet } from "@/lib/upload-paths";
import { queueVocab } from "@/lib/vocab-queue";
import { errChain, firstLine } from "@/app/workshop/db-error";

/**
 * Server actions for /journal. Every one checks the session first. Model calls run only after
 * whatever he typed is saved; a failed call stores nothing from the call and leaves the entry
 * in the status it had, so the page can offer a retry.
 */

export type ActionResult = { ok: true } | { ok: false; error: string };
export type EntryResult = { ok: true; id: string } | { ok: false; error: string; id: string | null };

export interface DraftFields {
  text: string;
  intent?: string | null;
}

function cleanDraft(fields: DraftFields): DraftInput | string {
  const text = (fields.text ?? "").replace(/\r\n/g, "\n").trim();
  const intent = (fields.intent ?? "").trim() || null;
  if (!text) return "Write something first.";
  if (text.length > MAX_ENTRY_CHARS) return `Keep an entry under ${MAX_ENTRY_CHARS} characters (this one is ${text.length}).`;
  if (intent && intent.length > MAX_INTENT_CHARS) return `Keep the "what I meant" line under ${MAX_INTENT_CHARS} characters.`;
  return { text, intent };
}

function revalidateEntry(id: string) {
  revalidatePath("/journal");
  revalidatePath(`/journal/${id}`);
  revalidatePath("/");
}

/**
 * Runs `review` on the text and stores it (the entry moves to `hints`, original_text frozen).
 * Shared by the typed path and a confirmed transcription; `options.circled` only comes from
 * the handwritten one.
 */
async function runReview(entryId: string, input: DraftInput, options: ReviewOptions = {}): Promise<void> {
  const result = await review(input.text, input.intent, options);
  const prepared = prepareCorrections(input.text, result.corrections);
  const praise = preparePraise(input.text, result.usedWell);
  // One resolveTags call for every correction and used-well tag, re-sliced in order.
  const allTags = [...prepared.corrections.flatMap((c) => c.tags), ...result.usedWell.flatMap((u) => u.tags)];
  const resolved = await resolveTags(allTags);
  let cursor = 0;
  const take = (n: number) => {
    const out = resolved.slice(cursor, cursor + n);
    cursor += n;
    return out;
  };
  const corrections = prepared.corrections.map((c) => ({ ...c, tags: take(c.tags.length) }));
  const usedWell = result.usedWell.map((u) => ({ quote: u.quote.trim(), note: u.note, tags: take(u.tags.length) }));
  await storeReview(entryId, input.text, {
    corrections,
    dropped: prepared.dropped,
    naturalText: result.naturalText,
    naturalReading: result.naturalReading,
    gloss: result.gloss,
    naturalNotes: result.naturalNotes,
    // The jsonb mirror keeps every used-well note (the report counts their tags); the praise notes only the anchored ones.
    usedWell,
    overall: result.overall,
    praise: praise.praise.map(({ source, tags: _tags, ...p }) => {
      void _tags;
      return { ...p, tags: usedWell[source]?.tags ?? [] };
    }),
    model: DEFAULT_MODEL,
    promptVersion: reviewPromptVersion(options),
  });
}

// ---- Handwritten -----------------------------------------------------------------------------------

export interface PhotoEntryFields {
  /** Stored paths from the compose form's uploads, `journal/<id>/page-N.jpg`, in page order. */
  imagePaths: string[];
  intent?: string | null;
}

export type TranscribeActionResult = { ok: true; text: string } | { ok: false; error: string };

/** Transcribes the entry's photos and stores the result (status → transcript_review). */
async function runTranscription(id: string): Promise<TranscribeActionResult> {
  const entry = await getEntryRow(id);
  if (!entry) return { ok: false, error: "That entry no longer exists." };
  if (!canTranscribe(entry.status, entry.medium)) {
    return { ok: false, error: "This entry's transcription is already confirmed. Reload the page." };
  }
  if (entry.status === "draft") assertTransition(entry.status, "transcript_review", entry.medium);
  const images = await Promise.all(entry.imagePaths.map((p) => loadImageAsBase64(p)));
  const result = await transcribe(images);
  if (!(await storeTranscript(id, result))) return { ok: false, error: "This entry changed while it was being read. Reload the page." };
  return { ok: true, text: result.text };
}

/**
 * "Transcribe" on /journal/new: the photos are already uploaded under `journal/<id>/`; this
 * creates the handwritten entry with that id (a draft holding the photos), then runs
 * `transcribe`. A failed call leaves the draft and its photos and returns its id, so the
 * form (or the entry page) can retry. If the entry can't even be created, the uploads go.
 */
export async function transcribeJournalPhotos(fields: PhotoEntryFields): Promise<EntryResult> {
  await requireActionSession();
  const upload = validateUploadSet(fields?.imagePaths, "journal");
  if (!upload.ok) return { ok: false, error: upload.error, id: null };
  const intent = (fields.intent ?? "").trim() || null;
  if (intent && intent.length > MAX_INTENT_CHARS) return { ok: false, error: `Keep the "what I meant" line under ${MAX_INTENT_CHARS} characters.`, id: null };
  const id = upload.id;

  let created: boolean;
  try {
    created = await createHandwrittenDraft({ id, imagePaths: upload.paths, intent });
  } catch (e) {
    // No entry holds these photos, so they would be orphans.
    await deleteStoredFiles(upload.paths);
    return { ok: false, error: humanize(e), id: null };
  }
  if (!created) {
    // A retry from the form after a failed call: the entry must be this one, with these photos.
    // Never delete here: the photos belong to the existing entry.
    try {
      const existing = await getEntryRow(id);
      if (!existing || existing.medium !== "handwritten" || existing.imagePaths.join("\n") !== upload.paths.join("\n")) {
        return { ok: false, error: "Those photos already belong to another entry. Reload the page and pick them again.", id: null };
      }
    } catch (e) {
      return { ok: false, error: humanize(e), id: null };
    }
  }

  try {
    const r = await runTranscription(id);
    revalidateEntry(id);
    return r.ok ? { ok: true, id } : { ok: false, error: r.error, id };
  } catch (e) {
    revalidateEntry(id);
    return { ok: false, error: humanize(e), id };
  }
}

/** "Try again" on a handwritten draft, or "Retry transcription" from transcription review. Returns the new text. */
export async function retryJournalTranscription(id: string): Promise<TranscribeActionResult> {
  await requireActionSession();
  try {
    const r = await runTranscription(id);
    revalidateEntry(id);
    return r;
  } catch (e) {
    revalidateEntry(id);
    return { ok: false, error: humanize(e) };
  }
}

/**
 * "Confirm transcription": his edited text becomes original_text (frozen once the review
 * runs; transcript_raw is kept), then `review` runs exactly as for a typed entry, with the
 * page's circled words still in the text as extra context. A failed review keeps the edits
 * and leaves the entry in transcription review.
 */
export async function confirmJournalTranscript(id: string, fields: DraftFields): Promise<ActionResult> {
  await requireActionSession();
  const input = cleanDraft(fields);
  if (typeof input === "string") return { ok: false, error: input };
  try {
    const entry = await getEntryRow(id);
    if (!entry) return { ok: false, error: "That entry no longer exists." };
    assertTransition(entry.status, "hints", entry.medium);
    if (!(await saveTranscriptEdit(id, input))) return { ok: false, error: "This entry is no longer in transcription review. Reload the page." };
    await runReview(id, input, { circled: circledWords(input.text, entry.transcriptFlags) });
    revalidateEntry(id);
    return { ok: true };
  } catch (e) {
    revalidatePath(`/journal/${id}`);
    return { ok: false, error: humanize(e) };
  }
}

export type QueueWordResult = { ok: true; text: string; created: boolean } | { ok: false; error: string };

/** "Queue this word": the correction's fix (and its reading) into the vocab queue, labelled with the entry. */
export async function queueJournalWord(correctionId: string): Promise<QueueWordResult> {
  await requireActionSession();
  try {
    const correction = await getCorrection(correctionId);
    if (!correction) return { ok: false, error: "That correction no longer exists." };
    if (!isQueueable(correction)) return { ok: false, error: "Only a gap or a vocabulary correction can be queued." };
    const entry = await getEntryRow(correction.entryId);
    if (!entry) return { ok: false, error: "That entry no longer exists." };
    // Per-note reveals (plan 11): a settled correction can be queued while the rest are still hints.
    if (correction.outcome === "open" || entry.status === "draft" || entry.status === "transcript_review") {
      return { ok: false, error: "See the answer first." };
    }
    const result = await queueVocab(
      [{ text: correction.fix, reading: correction.fixReading, context: correction.quote }],
      { at: new Date(), surface: "hub", label: `Journal ${entry.entryDate}`, entryId: entry.id },
    );
    const word = result.words[0];
    if (!word) return { ok: false, error: "Nothing to queue." };
    revalidatePath("/queue");
    revalidatePath("/");
    return { ok: true, text: word.text, created: word.created };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** "Close entry". */
export async function closeJournalEntry(id: string): Promise<ActionResult> {
  await requireActionSession();
  try {
    const entry = await getEntryRow(id);
    if (!entry) return { ok: false, error: "That entry no longer exists." };
    assertTransition(entry.status, "closed", entry.medium);
    // Evidence is written with the status change (lib/journal.ts closeEntry), never at review time.
    const result = await closeEntry(id);
    if (!result.closed) return { ok: false, error: "This entry changed while it was being closed. Reload the page." };
    revalidateEntry(id);
    revalidatePath("/journal/report");
    revalidatePath("/library");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** Delete an entry with its corrections and photos. The page navigates back to /journal. */
export async function deleteJournalEntry(id: string): Promise<ActionResult> {
  await requireActionSession();
  try {
    await deleteEntry(id);
    revalidatePath("/journal");
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

// ==== Journal v2 (docs/plans/11-journal-v2.md, phase A): the page ==================================

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export type TodayResult = { ok: true; id: string; created: boolean } | { ok: false; error: string };

/** The blank page's first keystroke: today's typed draft, created when there is none. */
export async function ensureTodayEntry(): Promise<TodayResult> {
  await requireActionSession();
  try {
    const r = await ensureTodayDraft();
    if (r.created) revalidatePath("/journal");
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

export type AutosaveResult = { ok: true; outcome: Exclude<AutosaveOutcome, "not_draft"> } | { ok: false; error: string };

/** Length checks for a draft; empty text is allowed (he may have deleted everything). */
function draftInput(text: unknown, intent: unknown): DraftInput | string {
  const t = (typeof text === "string" ? text : "").replace(/\r\n/g, "\n");
  const i = (typeof intent === "string" ? intent : "").trim() || null;
  if (t.length > MAX_ENTRY_CHARS) return `Keep an entry under ${MAX_ENTRY_CHARS} characters (this one is ${t.length}).`;
  if (i && i.length > MAX_INTENT_CHARS) return `Keep the intent under ${MAX_INTENT_CHARS} characters.`;
  return { text: t, intent: i };
}

/**
 * Autosave (the client debounces: 1.5 s idle, on blur, before a review). Idempotent: the same
 * text again writes nothing. The text is stored as typed (line breaks kept, no trim), so the
 * caret never jumps when the page reloads it.
 */
export async function autosaveDraft(id: string, text: string, intent: string | null): Promise<AutosaveResult> {
  await requireActionSession();
  if (!isId(id)) return { ok: false, error: "That entry doesn't exist." };
  const input = draftInput(text, intent);
  if (typeof input === "string") return { ok: false, error: input };
  try {
    const outcome = await storeAutosave(id, input);
    if (outcome === "not_draft") return { ok: false, error: "This page has already been read. Reload it." };
    return { ok: true, outcome };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/**
 * 先生に読んでもらう: saves the latest text when it is passed, then runs `review` on the stored
 * draft. A failed call leaves the draft as it was, so the page can retry.
 */
export async function requestReview(id: string, fields?: { text: string; intent: string | null }): Promise<ActionResult> {
  await requireActionSession();
  if (!isId(id)) return { ok: false, error: "That entry doesn't exist." };
  try {
    if (fields) {
      const input = draftInput(fields.text, fields.intent);
      if (typeof input === "string") return { ok: false, error: input };
      if ((await storeAutosave(id, input)) === "not_draft") return { ok: false, error: "This page has already been read. Reload it." };
    }
    const entry = await getEntryRow(id);
    if (!entry) return { ok: false, error: "That entry no longer exists." };
    if (entry.medium !== "typed" || entry.status !== "draft") return { ok: false, error: "This page has already been read. Reload it." };
    const input = cleanDraft({ text: entry.originalText, intent: entry.intent });
    if (typeof input === "string") return { ok: false, error: input };
    await runReview(id, input);
    revalidateEntry(id);
    return { ok: true };
  } catch (e) {
    revalidatePath(`/journal/${id}`);
    return { ok: false, error: humanize(e) };
  }
}

/** Loads a correction and checks it belongs to the entry. */
async function correctionOf(id: string, correctionId: string) {
  if (!isId(id) || !isId(correctionId)) return null;
  const c = await getCorrection(correctionId);
  return c && c.entryId === id ? c : null;
}

/** Saves his attempt at one correction (and the optional confidence tap). No model call. */
export async function attemptCorrection(id: string, correctionId: string, attempt: string, confidence?: CorrectionConfidence | null): Promise<ActionResult> {
  await requireActionSession();
  const text = cleanAttempt(attempt);
  if (text.length > MAX_ATTEMPT_CHARS) return { ok: false, error: `Keep a fix under ${MAX_ATTEMPT_CHARS} characters.` };
  if (confidence !== undefined && confidence !== null && !isConfidence(confidence)) return { ok: false, error: "Unknown confidence." };
  try {
    const [entry, c] = await Promise.all([getEntryRow(id), correctionOf(id, correctionId)]);
    if (!entry || !c) return { ok: false, error: "That note no longer exists. Reload the page." };
    if (!canWorkOnCorrection(entry.status, c.outcome)) return { ok: false, error: "This note is already settled. Reload the page." };
    if (!(await saveAttempt(correctionId, text, confidence))) return { ok: false, error: "This note is already settled. Reload the page." };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

export type CheckResult = { ok: true; outcomes: { id: string; outcome: "self-fixed" | "revealed" }[] } | { ok: false; error: string };

/**
 * 確かめる: runs `recheck` on the saved attempts of these open corrections (one note, or several
 * at once). An attempt that is the quote again is revealed without a model call. revised_text
 * is re-derived from every attempt each time; revision_notes only on the check that settles the
 * last open correction. A failed call changes nothing.
 */
export async function checkCorrections(id: string, correctionIds: string[]): Promise<CheckResult> {
  await requireActionSession();
  if (!isId(id) || !Array.isArray(correctionIds) || correctionIds.length === 0 || !correctionIds.every(isId)) {
    return { ok: false, error: "Nothing to check." };
  }
  try {
    const found = await getEntry(id);
    if (!found) return { ok: false, error: "That entry no longer exists." };
    const { entry, corrections } = found;
    if (entry.status !== "hints") return { ok: false, error: "This entry is already revealed. Reload the page." };
    const asked = new Set(correctionIds);
    const targets = corrections.filter((c) => asked.has(c.id) && c.outcome === "open");
    if (targets.length === 0) return { ok: false, error: "Those notes are already settled. Reload the page." };
    if (targets.some((c) => c.attempt === null)) return { ok: false, error: "Write your fix in the note first." };

    const open = corrections.filter((c) => c.outcome === "open");
    const final = open.every((c) => asked.has(c.id));
    const revisedText = applyAttempts(entry.originalText, corrections);
    const toAsk = targets.filter((c) => !isUnchangedAttempt(c.quote, c.attempt ?? ""));
    const result =
      toAsk.length === 0
        ? { verdicts: [], newErrors: [] }
        : await recheck(
            entry.originalText,
            toAsk.map((c) => ({ position: c.position, quote: c.quote, start: c.start, end: c.end, fix: c.fix, explanation: c.explanation, attempt: c.attempt ?? "" })),
            final ? revisedText : null,
          );
    const outcomes = recheckOutcomes(targets, result.verdicts);
    await applyChecks(id, { outcomes, revisedText, revisionNotes: final ? result.newErrors : null });
    revalidateEntry(id);
    return { ok: true, outcomes: [...outcomes].map(([cid, outcome]) => ({ id: cid, outcome })) };
  } catch (e) {
    revalidatePath(`/journal/${id}`);
    return { ok: false, error: humanize(e) };
  }
}

/** 答えを見る on one note. */
export async function revealCorrection(id: string, correctionId: string): Promise<ActionResult> {
  await requireActionSession();
  try {
    const [entry, c] = await Promise.all([getEntryRow(id), correctionOf(id, correctionId)]);
    if (!entry || !c) return { ok: false, error: "That note no longer exists. Reload the page." };
    if (!canWorkOnCorrection(entry.status, c.outcome)) return { ok: false, error: "This note is already settled. Reload the page." };
    await storeRevealCorrection(id, correctionId);
    revalidateEntry(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** "Reveal all": every open correction revealed and the entry moves to `revealed`. */
export async function revealAll(id: string): Promise<ActionResult> {
  await requireActionSession();
  try {
    const entry = isId(id) ? await getEntryRow(id) : null;
    if (!entry) return { ok: false, error: "That entry no longer exists." };
    assertTransition(entry.status, "revealed", entry.medium);
    await storeRevealAll(id);
    revalidateEntry(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

async function setDismissed(id: string, correctionId: string, dismissed: boolean): Promise<ActionResult> {
  try {
    const [entry, c] = await Promise.all([getEntryRow(id), correctionOf(id, correctionId)]);
    if (!entry || !c) return { ok: false, error: "That note no longer exists. Reload the page." };
    if (!canDismissCorrection(entry.status, c.outcome)) {
      return { ok: false, error: entry.status === "closed" ? "This entry is closed." : "See the answer first." };
    }
    if (dismissed === (c.outcome === "dismissed")) return { ok: true };
    await setCorrectionOutcome(correctionId, dismissed ? "dismissed" : "revealed");
    revalidateEntry(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** 間違いじゃない: the reviewer was wrong. Kept, collapsed, out of every count and the evidence. */
export async function dismissCorrection(id: string, correctionId: string): Promise<ActionResult> {
  await requireActionSession();
  return setDismissed(id, correctionId, true);
}

/** Undo 間違いじゃない (back to revealed). */
export async function undismissCorrection(id: string, correctionId: string): Promise<ActionResult> {
  await requireActionSession();
  return setDismissed(id, correctionId, false);
}

/** Resolve a margin note (or undo it). */
export async function resolveNote(noteId: string, resolved = true): Promise<ActionResult> {
  await requireActionSession();
  try {
    const note = isId(noteId) ? await getNote(noteId) : null;
    if (!note) return { ok: false, error: "That note no longer exists." };
    const entryId = await setNoteResolved(noteId, resolved);
    if (entryId) revalidateEntry(entryId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

// ==== Journal v2 (docs/plans/11-journal-v2.md, phase B): highlight and ask ==========================

const READING: readonly JournalStatus[] = ["hints", "revealed", "closed"];

/**
 * The entry a selection belongs to, checked: it is in reading mode and the selection is
 * exactly what the client says, a cleaned span of `original_text` (the 400 of the brief).
 */
async function selectionOn(entryId: unknown, raw: unknown): Promise<{ entry: NonNullable<Awaited<ReturnType<typeof getEntryRow>>>; sel: TextSelection } | string> {
  if (!isId(entryId)) return "That entry doesn't exist.";
  const r = (raw ?? {}) as Partial<TextSelection>;
  if (typeof r.start !== "number" || typeof r.end !== "number" || typeof r.quote !== "string") return "Select some of the text first.";
  const entry = await getEntryRow(entryId);
  if (!entry) return "That entry no longer exists.";
  if (!READING.includes(entry.status)) return "Notes open once the tutor has read the entry.";
  const sel = cleanSelection(entry.originalText, r.start, r.end);
  if (!sel || sel.start !== r.start || sel.end !== r.end || sel.quote !== r.quote) return "That selection doesn't match the entry's text. Reload the page and select it again.";
  return { entry, sel };
}

export type NoteResult = { ok: true; id: string } | { ok: false; error: string };

/**
 * "Note" or "Ask" on a selection: a `note` (body may start empty; he types it in the margin)
 * or a `question` (body = the question). Anchored here, from the offsets, with fresh context.
 */
export async function addJournalNote(entryId: string, selection: TextSelection, kind: "note" | "question", body = ""): Promise<NoteResult> {
  await requireActionSession();
  if (kind !== "note" && kind !== "question") return { ok: false, error: "Unknown note kind." };
  const text = cleanNoteText(body);
  const max = kind === "question" ? MAX_QUESTION_CHARS : MAX_NOTE_CHARS;
  if (text.length > max) return { ok: false, error: `Keep it under ${max} characters.` };
  if (kind === "question" && !text) return { ok: false, error: "Type your question first." };
  try {
    const found = await selectionOn(entryId, selection);
    if (typeof found === "string") return { ok: false, error: found };
    const anchor = anchorAt(found.entry.originalText, found.sel.start, found.sel.end);
    if (!anchor) return { ok: false, error: "That selection doesn't match the entry's text." };
    const id = await addSelfNote(found.entry.id, { kind, quote: found.sel.quote, ...anchor, body: text });
    revalidateEntry(found.entry.id);
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** His note's text, autosaved on blur. */
export async function updateJournalNote(noteId: string, body: string): Promise<ActionResult> {
  await requireActionSession();
  const text = cleanNoteText(body);
  if (text.length > MAX_NOTE_CHARS) return { ok: false, error: `Keep a note under ${MAX_NOTE_CHARS} characters.` };
  try {
    const entryId = isId(noteId) ? await setNoteBody(noteId, text) : null;
    if (!entryId) return { ok: false, error: "That note no longer exists." };
    revalidateEntry(entryId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

export type AnswerResult = { ok: true; answer: string } | { ok: false; error: string };

/**
 * The one-shot answer to a question note (phase C replaces it with a thread). Runs after the
 * question is stored, so a failed call leaves the question on the page with a retry.
 */
export async function answerJournalQuestion(noteId: string): Promise<AnswerResult> {
  await requireActionSession();
  try {
    const note = isId(noteId) ? await getNote(noteId) : null;
    if (!note || note.kind !== "question") return { ok: false, error: "That question no longer exists." };
    const page = await getEntryPage(note.entryId);
    if (!page) return { ok: false, error: "That entry no longer exists." };
    const { entry, corrections, notes } = page;
    const text = entry.originalText;
    const at = resolveNoteAnchor(text, note);
    const answer = await answerQuestion({
      entryDate: entry.entryDate,
      status: entry.status,
      text,
      intent: entry.intent,
      natural: entry.naturalText,
      corrections: corrections.map((c) => ({ quote: c.quote, category: c.category, hint: c.hint, outcome: c.outcome, fix: c.fix, explanation: c.explanation })),
      notes: notes.filter((n) => n.id !== note.id && n.resolvedAt === null).map((n) => ({ kind: n.kind, quote: n.quote, body: n.body })),
      selection: { quote: note.quote, sentence: at ? selectionSentence(text, at.start, at.end).text : note.quote },
      question: note.body,
    });
    await setNoteAnswer(note.id, answer);
    revalidateEntry(note.entryId);
    return { ok: true, answer };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** "Save as insight" on an answered question: the question and answer as a `hub` insight (lib/ledger.ts logInsight). */
export async function saveQuestionInsight(noteId: string): Promise<ActionResult> {
  await requireActionSession();
  try {
    const note = isId(noteId) ? await getNote(noteId) : null;
    if (!note || note.kind !== "question" || !note.answer) return { ok: false, error: "There is no answer to save yet." };
    const entry = await getEntryRow(note.entryId);
    await logInsight({
      text: `Journal ${entry?.entryDate ?? ""} question on 「${note.quote}」: ${note.body}\n\n${note.answer}`,
      tags: ["journal", "question"],
      source: "hub",
    });
    revalidatePath("/insights");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

// ==== Journal v2 (docs/plans/11-journal-v2.md, phase C): the tutor beside the page =================

/**
 * "Save as note" on a tutor answer: a `tutor` note on the entry, linked to its thread. The
 * thread must be this entry's. Anchored to the thread's selection when it still matches the
 * text; without one (or if the text no longer matches) it is unanchored and sits at the end of
 * the margin under "From the tutor".
 */
export async function saveTutorNote(
  entryId: string,
  input: { threadId: string; body: string; selection: TextSelection | null },
): Promise<NoteResult> {
  await requireActionSession();
  const body = cleanNoteText(input?.body);
  if (!body) return { ok: false, error: "The note is empty." };
  if (body.length > MAX_TUTOR_NOTE_CHARS) return { ok: false, error: `Keep it under ${MAX_TUTOR_NOTE_CHARS} characters.` };
  if (!isId(entryId) || !isId(input.threadId)) return { ok: false, error: "That thread doesn't belong to this entry." };
  try {
    const thread = await getThread(input.threadId);
    if (!thread || thread.contextKind !== "journal_entry" || thread.contextId !== entryId) return { ok: false, error: "That thread doesn't belong to this entry." };
    const entry = await getEntryRow(entryId);
    if (!entry) return { ok: false, error: "That entry no longer exists." };
    if (!READING.includes(entry.status)) return { ok: false, error: "Notes open once the tutor has read the entry." };
    const text = entry.originalText;
    const r = input.selection;
    const sel = r && typeof r.start === "number" && typeof r.end === "number" ? cleanSelection(text, r.start, r.end) : null;
    const anchor = sel && sel.quote === r?.quote ? anchorAt(text, sel.start, sel.end) : null;
    const id = await addTutorNote(entry.id, {
      ...(sel && anchor ? { quote: sel.quote, ...anchor } : { quote: "", prefix: "", suffix: "", start: null, end: null }),
      body,
      threadId: thread.id,
    });
    revalidateEntry(entry.id);
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** "Queue word" on a selection: the selected text itself, no reading, its sentence as context. */
export async function queueSelectedWord(entryId: string, selection: TextSelection): Promise<QueueWordResult> {
  await requireActionSession();
  try {
    const found = await selectionOn(entryId, selection);
    if (typeof found === "string") return { ok: false, error: found };
    if (!isWordSelection(found.sel.quote)) return { ok: false, error: "Select a single word to queue it." };
    const { entry, sel } = found;
    const result = await queueVocab(
      [{ text: sel.quote, reading: null, context: selectionSentence(entry.originalText, sel.start, sel.end).text }],
      { at: new Date(), surface: "hub", label: `Journal ${entry.entryDate}`, entryId: entry.id },
    );
    const word = result.words[0];
    if (!word) return { ok: false, error: "Nothing to queue." };
    revalidatePath("/queue");
    revalidatePath("/");
    return { ok: true, text: word.text, created: word.created };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/**
 * "Card" on a selection: an output card from the form he filled in, linked to the entry (no
 * correction). Unlike a card from a correction this is allowed while notes are still hints:
 * he chose the sentence, and nothing in it is a fix he has not seen.
 */
export async function saveSelectionCard(entryId: string, draft: { japanese?: string; reading?: string; promptEn?: string; hint?: string }): Promise<ActionResult> {
  await requireActionSession();
  const fields = cleanCardFields(draft ?? {});
  if (typeof fields === "string") return { ok: false, error: fields };
  try {
    const entry = isId(entryId) ? await getEntryRow(entryId) : null;
    if (!entry) return { ok: false, error: "That entry no longer exists." };
    if (!READING.includes(entry.status)) return { ok: false, error: "Cards open once the tutor has read the entry." };
    await createOutputCard({ ...fields, origin: "journal", entryId, correctionId: null });
    revalidatePath(`/journal/${entryId}`);
    revalidatePath("/journal/cards");
    revalidatePath("/journal");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

export type RailResult = ({ ok: true } & RailPage) | { ok: false; error: string };

/** One page of the archive rail (newest first), optionally filtered by the search box. */
export async function listEntriesForRail(opts: { cursor?: string | null; q?: string | null } = {}): Promise<RailResult> {
  await requireActionSession();
  const cursor = opts.cursor ? decodeRailCursor(opts.cursor) : null;
  if (opts.cursor && !cursor) return { ok: false, error: "Bad page cursor. Reload the page." };
  try {
    return { ok: true, ...(await listRail({ cursor, q: cleanSearch(opts.q) })) };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

export type CalendarResult = ({ ok: true } & CalendarMonth) | { ok: false; error: string };

/** The mini calendar's filled days for a "YYYY-MM" month. */
export async function monthCalendar(yyyymm: string): Promise<CalendarResult> {
  await requireActionSession();
  const key = parseMonthKey(yyyymm);
  if (!key) return { ok: false, error: "Bad month." };
  try {
    return { ok: true, ...(await loadMonthCalendar(key)) };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

function humanize(e: unknown): string {
  const msg = errChain(e);
  if (/api[_-]?key|authentication|401/i.test(msg)) {
    return "Claude API key missing or invalid — set ANTHROPIC_API_KEY in .env.local.";
  }
  if (/overloaded|529|rate.?limit|429/i.test(msg)) {
    return "Claude is busy right now. Wait a minute and try again.";
  }
  if (/DATABASE_URL/i.test(msg)) {
    return "Database not configured — set DATABASE_URL in .env.local.";
  }
  if (/relation .* does not exist|does not exist|42P01|undefined_table/i.test(msg)) {
    return "Database is connected but the journal tables don't exist yet — run `npm run db:push`.";
  }
  return firstLine(msg);
}

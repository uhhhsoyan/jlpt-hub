"use server";

import { revalidatePath } from "next/cache";
import { requireActionSession } from "@/lib/auth";
import { DEFAULT_MODEL } from "@/lib/models";
import {
  applyRecheck,
  closeEntry,
  createDraft,
  createHandwrittenDraft,
  deleteEntry,
  getCorrection,
  getEntry,
  getEntryRow,
  revealAll,
  saveDraft,
  saveRevision,
  saveTranscriptEdit,
  setCorrectionOutcome,
  storeReview,
  storeTranscript,
  type DraftInput,
} from "@/lib/journal";
import {
  assertTransition,
  canTranscribe,
  circledWords,
  isQueueable,
  isUnchangedRevision,
  MAX_ENTRY_CHARS,
  MAX_INTENT_CHARS,
  prepareCorrections,
  recheckOutcomes,
} from "@/lib/journal-core";
import { recheck, review, reviewPromptVersion, transcribe, type ReviewOptions } from "@/lib/journal-feedback";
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

/** Save a draft: creates it when `id` is null. */
export async function saveJournalDraft(id: string | null, fields: DraftFields): Promise<EntryResult> {
  await requireActionSession();
  const input = cleanDraft(fields);
  if (typeof input === "string") return { ok: false, error: input, id };
  try {
    if (id === null) {
      const newId = await createDraft(input);
      revalidatePath("/journal");
      return { ok: true, id: newId };
    }
    if (!(await saveDraft(id, input))) return { ok: false, error: "This entry is no longer a draft. Reload the page.", id };
    revalidateEntry(id);
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: humanize(e), id };
  }
}

/**
 * "Get feedback": saves the draft (creating it when `id` is null), then runs `review` and
 * stores the result. On a failed call the draft is kept and its id returned, so the form can
 * retry against the same entry.
 */
export async function getJournalFeedback(id: string | null, fields: DraftFields): Promise<EntryResult> {
  await requireActionSession();
  const input = cleanDraft(fields);
  if (typeof input === "string") return { ok: false, error: input, id };

  let entryId = id;
  try {
    if (entryId === null) {
      entryId = await createDraft(input);
    } else if (!(await saveDraft(entryId, input))) {
      return { ok: false, error: "This entry is no longer a draft. Reload the page.", id: entryId };
    }
  } catch (e) {
    return { ok: false, error: humanize(e), id: entryId };
  }

  try {
    await runReview(entryId, input);
    revalidateEntry(entryId);
    return { ok: true, id: entryId };
  } catch (e) {
    revalidatePath("/journal");
    return { ok: false, error: humanize(e), id: entryId };
  }
}

/**
 * Runs `review` on the text and stores it (the entry moves to `hints`, original_text frozen).
 * Shared by the typed path and a confirmed transcription; `options.circled` only comes from
 * the handwritten one.
 */
async function runReview(entryId: string, input: DraftInput, options: ReviewOptions = {}): Promise<void> {
  const result = await review(input.text, input.intent, options);
  const prepared = prepareCorrections(input.text, result.corrections);
  // One resolveTags call for every correction and used-well tag, re-sliced in order.
  const allTags = [...prepared.corrections.flatMap((c) => c.tags), ...result.usedWell.flatMap((u) => u.tags)];
  const resolved = await resolveTags(allTags);
  let cursor = 0;
  const take = (n: number) => {
    const out = resolved.slice(cursor, cursor + n);
    cursor += n;
    return out;
  };
  await storeReview(entryId, input.text, {
    corrections: prepared.corrections.map((c) => ({ ...c, tags: take(c.tags.length) })),
    dropped: prepared.dropped,
    naturalText: result.naturalText,
    naturalReading: result.naturalReading,
    gloss: result.gloss,
    naturalNotes: result.naturalNotes,
    usedWell: result.usedWell.map((u) => ({ quote: u.quote, note: u.note, tags: take(u.tags.length) })),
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

/**
 * "Check my fixes": saves the revision, runs `recheck` over the open corrections and moves
 * the entry to `revealed`. A revision that changes nothing skips the model call: nothing was
 * fixed, so every open correction is revealed.
 */
export async function checkJournalFixes(id: string, revisedRaw: string): Promise<ActionResult> {
  await requireActionSession();
  const revised = (revisedRaw ?? "").replace(/\r\n/g, "\n").trim();
  if (!revised) return { ok: false, error: "The revision is empty. Edit your text, or use “Just show me”." };
  if (revised.length > MAX_ENTRY_CHARS) return { ok: false, error: `Keep the revision under ${MAX_ENTRY_CHARS} characters.` };
  try {
    const found = await getEntry(id);
    if (!found) return { ok: false, error: "That entry no longer exists." };
    const { entry, corrections } = found;
    assertTransition(entry.status, "revealed", entry.medium);
    await saveRevision(id, revised);

    const open = corrections.filter((c) => c.outcome === "open");
    if (open.length === 0 || isUnchangedRevision(entry.originalText, revised)) {
      await applyRecheck(id, revised, recheckOutcomes(open, []), []);
      revalidateEntry(id);
      return { ok: true };
    }

    const result = await recheck(
      entry.originalText,
      open.map((c) => ({ position: c.position, quote: c.quote, fix: c.fix, explanation: c.explanation })),
      revised,
    );
    await applyRecheck(id, revised, recheckOutcomes(open, result.verdicts), result.newErrors);
    revalidateEntry(id);
    return { ok: true };
  } catch (e) {
    revalidatePath(`/journal/${id}`);
    return { ok: false, error: humanize(e) };
  }
}

/** "Just show me": reveal every open correction without a self-correction round. */
export async function revealJournalEntry(id: string): Promise<ActionResult> {
  await requireActionSession();
  try {
    const entry = await getEntryRow(id);
    if (!entry) return { ok: false, error: "That entry no longer exists." };
    assertTransition(entry.status, "revealed", entry.medium);
    await revealAll(id);
    revalidateEntry(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** Dismiss a correction the reviewer got wrong (or undo it). Revealed entries only. */
export async function setJournalCorrectionDismissed(correctionId: string, dismissed: boolean): Promise<ActionResult> {
  await requireActionSession();
  try {
    const correction = await getCorrection(correctionId);
    if (!correction) return { ok: false, error: "That correction no longer exists." };
    const entry = await getEntryRow(correction.entryId);
    if (!entry || entry.status !== "revealed") return { ok: false, error: "Corrections can be dismissed only while the entry is revealed." };
    await setCorrectionOutcome(correctionId, dismissed ? "dismissed" : "revealed");
    revalidateEntry(entry.id);
    return { ok: true };
  } catch (e) {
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
    if (!entry || (entry.status !== "revealed" && entry.status !== "closed")) {
      return { ok: false, error: "Reveal the entry first." };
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

"use server";

import { revalidatePath } from "next/cache";
import { requireActionSession } from "@/lib/auth";
import { getCorrection, getEntry } from "@/lib/journal";
import {
  cleanCardFields,
  correctedSentence,
  createOutputCard,
  deleteOutputCard,
  moveOutputCardStatus,
  setOutputCardStatus,
  updateOutputCard,
  type CardFields,
} from "@/lib/output-cards";
import { cardify } from "@/lib/output-cards-feedback";
import { isOutputCardStatus } from "@/lib/types";
import { errChain, firstLine } from "@/app/workshop/db-error";

/**
 * Server actions for output cards: making one from a journal entry (the first feeder) and
 * the moves on /journal/cards. Every one checks the session first.
 */

export type CardActionResult = { ok: true } | { ok: false; error: string };

/** The form's fields as text; hint "" when there is none. */
export interface CardDraft {
  japanese: string;
  reading: string;
  promptEn: string;
  hint: string;
}

/**
 * The prefilled form for "Make a card" on a correction. The Japanese is worked out here
 * (lib/output-cards-core.ts correctedSentence) and comes back even when the model call
 * fails, so the form is still usable: `error` then says why the other fields are empty.
 */
export type DraftCardResult = { ok: true; draft: CardDraft; wholeText: boolean } | { ok: false; error: string; draft: CardDraft | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function draftJournalCard(correctionId: string): Promise<DraftCardResult> {
  await requireActionSession();
  if (!UUID.test(correctionId)) return { ok: false, error: "That correction no longer exists.", draft: null };
  let japanese: string;
  let wholeText: boolean;
  let focus: { quote: string; fix: string; explanation: string };
  try {
    const found = await findCorrection(correctionId);
    if (typeof found === "string") return { ok: false, error: found, draft: null };
    const sentence = correctedSentence(found.text, found.corrections, correctionId);
    if (!sentence || !sentence.japanese) return { ok: false, error: "That correction is dismissed or no longer lines up with the text.", draft: null };
    japanese = sentence.japanese;
    wholeText = sentence.wholeText;
    focus = { quote: found.target.quote, fix: found.target.fix, explanation: found.target.explanation };
  } catch (e) {
    return { ok: false, error: humanize(e), draft: null };
  }
  const empty: CardDraft = { japanese, reading: "", promptEn: "", hint: "" };
  try {
    const r = await cardify(japanese, focus);
    return { ok: true, draft: { japanese, reading: r.reading, promptEn: r.promptEn, hint: r.hint }, wholeText };
  } catch (e) {
    return { ok: false, error: `Couldn't fill the card in (${humanize(e)}). Type the rest yourself.`, draft: empty };
  }
}

async function findCorrection(correctionId: string) {
  const correction = await getCorrection(correctionId);
  if (!correction) return "That correction no longer exists.";
  const found = await getEntry(correction.entryId);
  if (!found) return "That entry no longer exists.";
  if (found.entry.status !== "revealed" && found.entry.status !== "closed") return "Reveal the entry first.";
  return { text: found.entry.originalText, corrections: found.corrections, target: correction };
}

export interface SaveJournalCardInput extends Partial<CardDraft> {
  entryId: string;
  /** null for a card from the natural version. */
  correctionId: string | null;
}

/** "Save card": a new queued card with origin `journal`, linked to the entry and correction. */
export async function saveJournalCard(input: SaveJournalCardInput): Promise<CardActionResult> {
  await requireActionSession();
  const fields = cleanCardFields(input ?? {});
  if (typeof fields === "string") return { ok: false, error: fields };
  const { entryId, correctionId } = input;
  if (!UUID.test(entryId ?? "") || (correctionId !== null && !UUID.test(correctionId ?? ""))) {
    return { ok: false, error: "That entry no longer exists." };
  }
  try {
    const found = await getEntry(entryId);
    if (!found) return { ok: false, error: "That entry no longer exists." };
    if (found.entry.status !== "revealed" && found.entry.status !== "closed") return { ok: false, error: "Reveal the entry first." };
    if (correctionId !== null && !found.corrections.some((c) => c.id === correctionId)) {
      return { ok: false, error: "That correction no longer exists." };
    }
    await createOutputCard({ ...fields, origin: "journal", entryId, correctionId });
    revalidatePath(`/journal/${entryId}`);
    revalidateCards();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** Inline edit on /journal/cards: the four text fields. */
export async function updateCard(id: string, raw: Partial<CardDraft>): Promise<CardActionResult> {
  await requireActionSession();
  const fields: CardFields | string = cleanCardFields(raw ?? {});
  if (typeof fields === "string") return { ok: false, error: fields };
  if (!UUID.test(id)) return { ok: false, error: "That card no longer exists." };
  try {
    if (!(await updateOutputCard(id, fields))) return { ok: false, error: "That card no longer exists." };
    revalidateCards();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

export async function deleteCard(id: string): Promise<CardActionResult> {
  await requireActionSession();
  if (!UUID.test(id)) return { ok: false, error: "That card no longer exists." };
  try {
    await deleteOutputCard(id);
    revalidateCards();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** One or several cards → one status (per-row buttons and the selection bar). */
export async function setCardStatus(ids: string[], status: string): Promise<CardActionResult> {
  await requireActionSession();
  if (!isOutputCardStatus(status)) return { ok: false, error: `Unknown status ${status}.` };
  const clean = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && UUID.test(id));
  if (clean.length === 0) return { ok: false, error: "Select a card first." };
  try {
    await setOutputCardStatus(clean, status);
    revalidateCards();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

/** Everything currently queued → carded, for after an Anki import. Bound to a form on /journal/cards. */
export async function markAllQueuedCardsCarded(): Promise<void> {
  await requireActionSession();
  await moveOutputCardStatus("queued", "carded");
  revalidateCards();
}

function revalidateCards() {
  revalidatePath("/journal/cards");
  revalidatePath("/journal");
}

function humanize(e: unknown): string {
  const msg = errChain(e);
  if (/api[_-]?key|authentication|401/i.test(msg)) return "Claude API key missing or invalid — set ANTHROPIC_API_KEY in .env.local.";
  if (/overloaded|529|rate.?limit|429/i.test(msg)) return "Claude is busy right now. Wait a minute and try again.";
  if (/DATABASE_URL/i.test(msg)) return "Database not configured — set DATABASE_URL in .env.local.";
  if (/relation .* does not exist|does not exist|42P01|undefined_table/i.test(msg)) {
    return "The output_cards table doesn't exist yet — run `npm run db:push`.";
  }
  return firstLine(msg);
}

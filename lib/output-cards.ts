import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { journalEntries, outputCards, type OutputCardRow } from "@/lib/db/schema";
import { OUTPUT_CARD_STATUSES, type OutputCardOrigin, type OutputCardStatus } from "@/lib/types";
import type { CardFields } from "@/lib/output-cards-core";

export {
  cleanCardFields,
  correctedSentence,
  outputCardsExportFilename,
  toOutputCardTsv,
  type CardFields,
  type CardifyResult,
} from "@/lib/output-cards-core";

/**
 * Output cards (docs/plans/10-journal.md, phase 3): production cards made by hand from the
 * Hub, reviewed at /journal/cards, exported to Anki and marked carded or skipped, as the
 * vocab queue is (lib/vocab-queue.ts). No dedup: two cards from one correction are allowed.
 */

export type OutputCardFilter = OutputCardStatus | "all";

export interface OutputCardListRow extends OutputCardRow {
  /** The source journal entry's date, for the link back; null when there is none (or it was deleted). */
  entryDate: string | null;
}

export async function listOutputCards(opts: { status?: OutputCardFilter; limit?: number } = {}): Promise<OutputCardListRow[]> {
  const status = opts.status ?? "queued";
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const q = getDb()
    .select({ card: outputCards, entryDate: journalEntries.entryDate })
    .from(outputCards)
    .leftJoin(journalEntries, eq(outputCards.entryId, journalEntries.id));
  const rows =
    status === "all"
      ? await q.orderBy(asc(outputCards.status), desc(outputCards.createdAt)).limit(limit)
      : await q.where(eq(outputCards.status, status)).orderBy(desc(outputCards.createdAt)).limit(limit);
  return rows.map((r) => ({ ...r.card, entryDate: r.entryDate }));
}

export type OutputCardCounts = Record<OutputCardStatus, number>;

export async function countOutputCards(): Promise<OutputCardCounts> {
  const rows = await getDb()
    .select({ status: outputCards.status, n: sql<number>`count(*)::int` })
    .from(outputCards)
    .groupBy(outputCards.status);
  const out = Object.fromEntries(OUTPUT_CARD_STATUSES.map((s) => [s, 0])) as OutputCardCounts;
  for (const r of rows) if (r.status in out) out[r.status] = Number(r.n);
  return out;
}

export interface NewOutputCard extends CardFields {
  origin: OutputCardOrigin;
  entryId?: string | null;
  correctionId?: string | null;
}

export async function createOutputCard(card: NewOutputCard): Promise<OutputCardRow> {
  const [row] = await getDb()
    .insert(outputCards)
    .values({
      origin: card.origin,
      entryId: card.entryId ?? null,
      correctionId: card.correctionId ?? null,
      promptEn: card.promptEn,
      hint: card.hint,
      japanese: card.japanese,
      reading: card.reading,
      status: "queued",
    })
    .returning();
  return row;
}

/** Replaces the four text fields. Returns false when the card no longer exists. */
export async function updateOutputCard(id: string, fields: CardFields): Promise<boolean> {
  const rows = await getDb()
    .update(outputCards)
    .set({ ...fields, updatedAt: new Date() })
    .where(eq(outputCards.id, id))
    .returning({ id: outputCards.id });
  return rows.length > 0;
}

export async function deleteOutputCard(id: string): Promise<boolean> {
  const rows = await getDb().delete(outputCards).where(eq(outputCards.id, id)).returning({ id: outputCards.id });
  return rows.length > 0;
}

/** Returns how many rows changed. */
export async function setOutputCardStatus(ids: string[], status: OutputCardStatus): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await getDb()
    .update(outputCards)
    .set({ status, updatedAt: new Date() })
    .where(inArray(outputCards.id, ids))
    .returning({ id: outputCards.id });
  return rows.length;
}

/** Every card in one status to another ("mark all queued as carded" after an export). */
export async function moveOutputCardStatus(from: OutputCardStatus, to: OutputCardStatus): Promise<number> {
  const rows = await getDb()
    .update(outputCards)
    .set({ status: to, updatedAt: new Date() })
    .where(eq(outputCards.status, from))
    .returning({ id: outputCards.id });
  return rows.length;
}

export interface EntryCardCounts {
  /** Cards per correction id. */
  byCorrection: Record<string, number>;
  /** Cards from the entry with no correction: the natural version. */
  natural: number;
}

/** How many cards each part of one journal entry already has, for the "card saved" marks. */
export async function entryCardCounts(entryId: string): Promise<EntryCardCounts> {
  const rows = await getDb()
    .select({ correctionId: outputCards.correctionId, n: sql<number>`count(*)::int` })
    .from(outputCards)
    .where(and(eq(outputCards.entryId, entryId), eq(outputCards.origin, "journal")))
    .groupBy(outputCards.correctionId);
  const out: EntryCardCounts = { byCorrection: {}, natural: 0 };
  for (const r of rows) {
    if (r.correctionId) out.byCorrection[r.correctionId] = Number(r.n);
    else out.natural += Number(r.n);
  }
  return out;
}


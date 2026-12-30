import { and, gte, inArray, lte } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { items, journalCorrections, journalEntries } from "@/lib/db/schema";
import { entryDateFor } from "@/lib/journal-core";
import {
  buildJournalReport,
  DEFAULT_REPORT_WINDOW_DAYS,
  reportWindow,
  type JournalReport,
} from "@/lib/journal-report-core";

export type { JournalReport } from "@/lib/journal-report-core";

/**
 * The journal report (docs/plans/10-journal.md, "Evidence"): loads the reviewed entries dated
 * in the window, their corrections and the library rows their tags link to, then hands them
 * to buildJournalReport (lib/journal-report-core.ts). Shared by /journal/report and the
 * connector's get_journal_report, so both show the same numbers.
 */
export async function getJournalReport(
  options: { windowDays?: number; now?: Date } = {},
): Promise<JournalReport> {
  const windowDays = options.windowDays ?? DEFAULT_REPORT_WINDOW_DAYS;
  const today = entryDateFor(options.now ?? new Date());
  const { from, to } = reportWindow(today, windowDays);
  const db = getDb();
  const entries = await db
    .select({
      id: journalEntries.id,
      entryDate: journalEntries.entryDate,
      status: journalEntries.status,
      originalText: journalEntries.originalText,
      usedWell: journalEntries.usedWell,
    })
    .from(journalEntries)
    .where(
      and(
        gte(journalEntries.entryDate, from),
        lte(journalEntries.entryDate, to),
        inArray(journalEntries.status, ["hints", "revealed", "closed"]),
      ),
    );
  const corrections = entries.length
    ? await db
        .select({
          entryId: journalCorrections.entryId,
          outcome: journalCorrections.outcome,
          severity: journalCorrections.severity,
          category: journalCorrections.category,
          tags: journalCorrections.tags,
        })
        .from(journalCorrections)
        .where(inArray(journalCorrections.entryId, entries.map((e) => e.id)))
    : [];
  const itemIds = new Set<string>();
  for (const c of corrections) for (const t of c.tags) if (t.itemId) itemIds.add(t.itemId);
  for (const e of entries) for (const u of e.usedWell) for (const t of u.tags) if (t.itemId) itemIds.add(t.itemId);
  const itemRows = itemIds.size
    ? await db
        .select({ id: items.id, kind: items.kind, headword: items.headword, reading: items.reading })
        .from(items)
        .where(inArray(items.id, [...itemIds]))
    : [];
  return buildJournalReport({ entries, corrections, items: itemRows, today, windowDays });
}

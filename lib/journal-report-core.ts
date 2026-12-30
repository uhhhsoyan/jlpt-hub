import { countCorrections, entryDateFor, isOnFeed, selfFixRate, weekStart } from "./journal-core.ts";
import type { CorrectionOutcome, ItemKind, JournalSeverity, JournalStatus, QuestionTag } from "./types.ts";

/**
 * The journal report's pure math (docs/plans/10-journal.md, "Evidence"): misses by category
 * and by item, used-well by item, errors per 100 characters per entry, self-fix rate and
 * entries per week, over a window of days. No DB and no path aliases, so it unit-tests under
 * plain `node --test`; lib/journal-report.ts loads the rows, and the /journal/report page and
 * the connector's get_journal_report both serve what this returns.
 *
 * Only reviewed entries count (hints, revealed, closed: the statuses on the home feed), and
 * dismissed corrections drop out of every number except `totals.dismissed`.
 */

export const DEFAULT_REPORT_WINDOW_DAYS = 90;
export const MAX_REPORT_WINDOW_DAYS = 3650;
/** Rows kept in each by-item list. */
export const REPORT_TOP_ITEMS = 15;

export interface ReportEntry {
  id: string;
  /** YYYY-MM-DD, the learner's day in FEED_TIME_ZONE (journal_entries.entry_date). */
  entryDate: string;
  status: JournalStatus;
  originalText: string;
  usedWell: { tags: QuestionTag[] }[] | null;
}

export interface ReportCorrection {
  entryId: string;
  outcome: CorrectionOutcome;
  severity: JournalSeverity;
  category: string;
  tags: QuestionTag[] | null;
}

export interface ReportItem {
  id: string;
  kind: ItemKind;
  headword: string;
  reading: string | null;
}

export interface ItemCount {
  /** Null for a tag that matched no library item; `text` is then the tag text as given. */
  itemId: string | null;
  kind: ItemKind;
  /** The library headword when linked, else the tag text. */
  text: string;
  reading: string | null;
  /** Corrections (or used-well notes) naming it. */
  n: number;
  /** Distinct entries those came from. */
  entries: number;
}

export interface CategoryCount {
  category: string;
  n: number;
  errors: number;
  selfFixed: number;
}

export interface EntryRate {
  id: string;
  entryDate: string;
  characters: number;
  corrections: number;
  /** Non-dismissed corrections per 100 characters; null for an entry with no characters. */
  per100: number | null;
}

export interface WeekCount {
  /** The Monday that starts the week (YYYY-MM-DD). */
  weekStart: string;
  entries: number;
}

export interface JournalReport {
  windowDays: number;
  from: string;
  to: string;
  totals: {
    entries: number;
    closed: number;
    characters: number;
    corrections: number;
    errors: number;
    unnatural: number;
    selfFixed: number;
    revealed: number;
    open: number;
    dismissed: number;
    /** selfFixed / (selfFixed + revealed); null when nothing is settled yet. */
    selfFixRate: number | null;
    /** All non-dismissed corrections per 100 characters across the window; null with no characters. */
    errorsPer100: number | null;
  };
  missesByCategory: CategoryCount[];
  missesByItem: ItemCount[];
  usedWellByItem: ItemCount[];
  /** One row per entry, oldest first: the "over time" series. */
  errorRate: EntryRate[];
  /** Every week of the window, oldest first, empty weeks included. */
  entriesPerWeek: WeekCount[];
}

/** YYYY-MM-DD plus n days (n may be negative). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Clamps a requested window to whole days in [1, MAX_REPORT_WINDOW_DAYS]; anything unusable → the default. */
export function clampWindowDays(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 1) return DEFAULT_REPORT_WINDOW_DAYS;
  return Math.min(MAX_REPORT_WINDOW_DAYS, Math.floor(n));
}

/** The window's first and last day, inclusive: `days` days ending today. */
export function reportWindow(today: string, days: number): { from: string; to: string } {
  return { from: addDays(today, -(clampWindowDays(days) - 1)), to: today };
}

/**
 * Characters written, for the per-100 rate: code points with whitespace left out, so line
 * breaks and spaces between sentences do not dilute the rate.
 */
export function entryCharacters(text: string): number {
  return [...text.replace(/\s+/g, "")].length;
}

/** Corrections per 100 characters, rounded to one decimal; null when there is no text. */
export function per100(corrections: number, characters: number): number | null {
  if (characters <= 0) return null;
  return Math.round((corrections / characters) * 1000) / 10;
}

/** The Mondays from the week holding `from` to the week holding `to`, oldest first. */
export function weeksBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let w = weekStart(from), last = weekStart(to); w <= last; w = addDays(w, 7)) out.push(w);
  return out;
}

/** Entries per week over the window, empty weeks included. `entryDate` is already the learner's day. */
export function entriesPerWeek(entries: { entryDate: string }[], from: string, to: string): WeekCount[] {
  const counts = new Map(weeksBetween(from, to).map((w) => [w, 0]));
  for (const e of entries) {
    const w = weekStart(e.entryDate);
    const n = counts.get(w);
    if (n !== undefined) counts.set(w, n + 1);
  }
  return [...counts].map(([weekStart, entries]) => ({ weekStart, entries }));
}

/** Tags once each per correction or note: linked ones by item id, unlinked ones by kind + text. */
function distinctTags(tags: QuestionTag[] | null | undefined): QuestionTag[] {
  const seen = new Set<string>();
  const out: QuestionTag[] = [];
  for (const t of tags ?? []) {
    const key = t.itemId ?? `${t.kind}:${t.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

interface ItemTally {
  add(tags: QuestionTag[] | null | undefined, entryId: string): void;
  /** Most named first, then in more entries, then linked before unlinked, then by text. */
  top(limit: number): ItemCount[];
}

function itemTally(items: Map<string, ReportItem>): ItemTally {
  const rows = new Map<string, ItemCount & { entryIds: Set<string> }>();
  return {
    add(tags, entryId) {
      for (const t of distinctTags(tags)) {
        const item = t.itemId ? items.get(t.itemId) : undefined;
        const key = t.itemId ?? `${t.kind}:${t.text}`;
        let row = rows.get(key);
        if (!row) {
          row = {
            itemId: t.itemId,
            kind: item?.kind ?? t.kind,
            text: item?.headword ?? t.text,
            reading: item?.reading || null, // grammar items store "" for no reading
            n: 0,
            entries: 0,
            entryIds: new Set(),
          };
          rows.set(key, row);
        }
        row.n += 1;
        row.entryIds.add(entryId);
      }
    },
    top(limit) {
      return [...rows.values()]
        .map(({ entryIds, ...r }) => ({ ...r, entries: entryIds.size }))
        .sort((a, b) => b.n - a.n || b.entries - a.entries || Number(!!b.itemId) - Number(!!a.itemId) || a.text.localeCompare(b.text))
        .slice(0, limit);
    },
  };
}

export interface ReportInput {
  entries: ReportEntry[];
  corrections: ReportCorrection[];
  /** Library rows for the linked tags, for headwords and readings. */
  items: ReportItem[];
  /** The learner's day (entryDateFor(now)). */
  today: string;
  windowDays?: number;
  topItems?: number;
}

export function buildJournalReport(input: ReportInput): JournalReport {
  const windowDays = clampWindowDays(input.windowDays ?? DEFAULT_REPORT_WINDOW_DAYS);
  const { from, to } = reportWindow(input.today, windowDays);
  const topItems = input.topItems ?? REPORT_TOP_ITEMS;
  const entries = input.entries
    .filter((e) => isOnFeed(e.status) && e.entryDate >= from && e.entryDate <= to)
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.id.localeCompare(b.id));
  const inWindow = new Set(entries.map((e) => e.id));
  const corrections = input.corrections.filter((c) => inWindow.has(c.entryId));
  const items = new Map(input.items.map((i) => [i.id, i]));

  const categories = new Map<string, CategoryCount>();
  const misses = new Map<string, ReportCorrection[]>();
  for (const c of corrections) {
    if (c.outcome === "dismissed") continue;
    const row = categories.get(c.category) ?? { category: c.category, n: 0, errors: 0, selfFixed: 0 };
    row.n += 1;
    if (c.severity === "error") row.errors += 1;
    if (c.outcome === "self-fixed") row.selfFixed += 1;
    categories.set(c.category, row);
    const list = misses.get(c.entryId);
    if (list) list.push(c);
    else misses.set(c.entryId, [c]);
  }

  const missTally = itemTally(items);
  const usedTally = itemTally(items);
  const errorRate: EntryRate[] = [];
  let characters = 0;
  for (const e of entries) {
    const live = misses.get(e.id) ?? [];
    for (const c of live) missTally.add(c.tags, e.id);
    for (const u of e.usedWell ?? []) usedTally.add(u.tags, e.id);
    const chars = entryCharacters(e.originalText);
    characters += chars;
    errorRate.push({ id: e.id, entryDate: e.entryDate, characters: chars, corrections: live.length, per100: per100(live.length, chars) });
  }

  const counts = countCorrections(corrections);
  return {
    windowDays,
    from,
    to,
    totals: {
      entries: entries.length,
      closed: entries.filter((e) => e.status === "closed").length,
      characters,
      corrections: counts.total,
      errors: counts.errors,
      unnatural: counts.unnatural,
      selfFixed: counts.selfFixed,
      revealed: counts.revealed,
      open: counts.open,
      dismissed: counts.dismissed,
      selfFixRate: selfFixRate(counts),
      errorsPer100: per100(counts.total, characters),
    },
    missesByCategory: [...categories.values()].sort((a, b) => b.n - a.n || a.category.localeCompare(b.category)),
    missesByItem: missTally.top(topItems),
    usedWellByItem: usedTally.top(topItems),
    errorRate,
    entriesPerWeek: entriesPerWeek(entries, from, to),
  };
}

// ---- Hindsight document ------------------------------------------------------------------------

export interface DigestEntry {
  entryDate: string;
  medium: "typed" | "handwritten";
  surface: string;
  closedAt: Date | null;
  usedWell: { tags: QuestionTag[] }[] | null;
}

export interface DigestCorrection {
  position: number;
  outcome: CorrectionOutcome;
  severity: JournalSeverity;
  category: string;
  explanation: string;
  tags: QuestionTag[] | null;
}

/** Longest summary paragraph kept in a journal document. */
export const DIGEST_SUMMARY_MAX = 1200;

const itemLabel = (r: ItemCount) => `${r.text} (${r.kind}${r.itemId ? "" : ", unlinked"})${r.n > 1 ? ` x${r.n}` : ""}`;

/**
 * The memory document for one closed entry (scripts/hindsight-mirror.mts, `journal:<id>`):
 * date, medium, counts, the categories and items missed, the items used well, and one
 * paragraph built from the corrections' explanations. No model call and none of his text:
 * the document says what went wrong, not what he wrote. Dismissed corrections are left out.
 */
export function journalDigest(entry: DigestEntry, corrections: DigestCorrection[], items: ReportItem[]): string {
  const byId = new Map(items.map((i) => [i.id, i]));
  const live = corrections.filter((c) => c.outcome !== "dismissed").sort((a, b) => a.position - b.position);
  const counts = countCorrections(corrections);
  const where = entry.surface === "claude-ai" ? "reviewed in a claude.ai chat" : "reviewed in the Hub";
  const lines = [
    `Journal entry written ${entry.entryDate} (${entry.medium}, ${where})` +
      (entry.closedAt ? `, closed ${entryDateFor(entry.closedAt)}` : "") +
      ". Free written production: evidence is exposure only, never accuracy.",
  ];
  if (counts.total === 0) {
    lines.push("No corrections" + (counts.dismissed ? ` (${counts.dismissed} dismissed as wrong)` : "") + ".");
  } else {
    lines.push(
      `Corrections: ${counts.total} (${counts.errors} errors, ${counts.unnatural} unnatural); ` +
        `${counts.selfFixed} self-fixed, ${counts.revealed} revealed` +
        (counts.dismissed ? `; ${counts.dismissed} dismissed as wrong` : "") +
        ".",
    );
    const cats = new Map<string, number>();
    for (const c of live) cats.set(c.category, (cats.get(c.category) ?? 0) + 1);
    lines.push(`Missed by category: ${[...cats].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`).join(", ")}.`);
    const missed = itemTally(byId);
    for (const c of live) missed.add(c.tags, "e");
    const missedItems = missed.top(Number.MAX_SAFE_INTEGER);
    if (missedItems.length) lines.push(`Items missed: ${missedItems.map(itemLabel).join("; ")}.`);
  }
  const used = itemTally(byId);
  for (const u of entry.usedWell ?? []) used.add(u.tags, "e");
  const usedItems = used.top(Number.MAX_SAFE_INTEGER);
  if (usedItems.length) lines.push(`Used well: ${usedItems.map(itemLabel).join("; ")}.`);
  const explained = live.filter((c) => c.explanation.trim()).map((c) => `${c.category}: ${c.explanation.trim().replace(/\s+/g, " ")}`);
  if (explained.length) {
    const paragraph = explained.map((x) => (/[.!?。]$/.test(x) ? x : `${x}.`)).join(" ");
    lines.push(`Summary: ${paragraph.length > DIGEST_SUMMARY_MAX ? `${paragraph.slice(0, DIGEST_SUMMARY_MAX - 1).trimEnd()}…` : paragraph}`);
  }
  return lines.join("\n");
}

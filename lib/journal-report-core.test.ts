import { test } from "node:test";
import assert from "node:assert/strict";
import { entryDateFor } from "./journal-core.ts";
import {
  addDays,
  buildJournalReport,
  clampWindowDays,
  DEFAULT_REPORT_WINDOW_DAYS,
  entriesPerWeek,
  entryCharacters,
  journalDigest,
  per100,
  reportWindow,
  weeksBetween,
  type DigestCorrection,
  type ReportCorrection,
  type ReportEntry,
} from "./journal-report-core.ts";
import type { QuestionTag } from "./types.ts";

// Invented sentences only: the repo is public (docs/plans/10-journal.md, "Not doing").
const TODAY = "2026-12-29";

const entry = (id: string, entryDate: string, text: string, extra: Partial<ReportEntry> = {}): ReportEntry => ({
  id,
  entryDate,
  status: "closed",
  originalText: text,
  usedWell: [],
  ...extra,
});

const tag = (text: string, itemId: string | null, kind: QuestionTag["kind"] = "grammar"): QuestionTag => ({ kind, text, itemId });

const corr = (entryId: string, extra: Partial<ReportCorrection> = {}): ReportCorrection => ({
  entryId,
  outcome: "revealed",
  severity: "error",
  category: "particle",
  tags: [],
  ...extra,
});

// ---- small helpers ------------------------------------------------------------------------------

test("addDays and reportWindow: inclusive windows ending today", () => {
  assert.equal(addDays("2026-12-29", 3), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.deepEqual(reportWindow(TODAY, 1), { from: TODAY, to: TODAY });
  assert.deepEqual(reportWindow(TODAY, 7), { from: "2026-12-23", to: TODAY });
});

test("clampWindowDays: whole days, defaults for junk", () => {
  assert.equal(clampWindowDays(undefined), DEFAULT_REPORT_WINDOW_DAYS);
  assert.equal(clampWindowDays("abc"), DEFAULT_REPORT_WINDOW_DAYS);
  assert.equal(clampWindowDays(0), DEFAULT_REPORT_WINDOW_DAYS);
  assert.equal(clampWindowDays("30"), 30);
  assert.equal(clampWindowDays(12.7), 12);
  assert.equal(clampWindowDays(1e9), 3650);
});

test("entryCharacters: code points, whitespace left out", () => {
  assert.equal(entryCharacters("雨です。\n 家にいます。"), 10);
  assert.equal(entryCharacters("𠮟る"), 2); // a surrogate pair counts once
  assert.equal(entryCharacters("  \n"), 0);
});

test("per100: corrections per 100 characters, one decimal; null with no text", () => {
  assert.equal(per100(2, 50), 4);
  assert.equal(per100(1, 30), 3.3);
  assert.equal(per100(0, 40), 0);
  assert.equal(per100(3, 0), null);
});

// ---- weeks ----------------------------------------------------------------------------------------

test("weeksBetween: Mondays covering the window, oldest first", () => {
  assert.deepEqual(weeksBetween("2026-12-16", "2026-12-29"), ["2026-12-14", "2026-12-21", "2026-12-28"]);
  assert.deepEqual(weeksBetween("2026-12-28", "2026-12-28"), ["2026-12-28"]);
});

test("entriesPerWeek: buckets by the learner's day in FEED_TIME_ZONE, empty weeks kept", () => {
  // 22:00 Pacific on Sunday Dec 27 is already Monday Dec 28 in UTC: it belongs to the week of Dec 21.
  const sundayNight = entryDateFor(new Date("2026-12-28T06:00:00.000Z"));
  const mondayMorning = entryDateFor(new Date("2026-12-28T17:00:00.000Z"));
  assert.equal(sundayNight, "2026-12-27");
  assert.equal(mondayMorning, "2026-12-28");
  const weeks = entriesPerWeek([{ entryDate: sundayNight }, { entryDate: mondayMorning }, { entryDate: "2026-12-29" }], "2026-12-09", TODAY);
  assert.deepEqual(weeks, [
    { weekStart: "2026-12-07", entries: 0 },
    { weekStart: "2026-12-14", entries: 0 },
    { weekStart: "2026-12-21", entries: 1 },
    { weekStart: "2026-12-28", entries: 2 },
  ]);
});

// ---- the report -------------------------------------------------------------------------------------

test("buildJournalReport: no entries is an all-zero report with a null self-fix rate", () => {
  const r = buildJournalReport({ entries: [], corrections: [], items: [], today: TODAY, windowDays: 14 });
  assert.equal(r.totals.entries, 0);
  assert.equal(r.totals.corrections, 0);
  assert.equal(r.totals.selfFixRate, null);
  assert.equal(r.totals.errorsPer100, null);
  assert.deepEqual(r.missesByCategory, []);
  assert.deepEqual(r.errorRate, []);
  assert.equal(r.entriesPerWeek.length, 3);
  assert.ok(r.entriesPerWeek.every((w) => w.entries === 0));
});

test("buildJournalReport: entries with no corrections give a zero rate and a null self-fix rate", () => {
  const r = buildJournalReport({ entries: [entry("e1", "2026-12-28", "今日は寒いです。")], corrections: [], items: [], today: TODAY });
  assert.equal(r.totals.selfFixRate, null);
  assert.equal(r.totals.errorsPer100, 0);
  assert.deepEqual(r.errorRate, [{ id: "e1", entryDate: "2026-12-28", characters: 8, corrections: 0, per100: 0 }]);
});

test("buildJournalReport: only open corrections (hints) leave the self-fix rate null", () => {
  const r = buildJournalReport({
    entries: [entry("e1", "2026-12-28", "今日は寒いです。", { status: "hints" })],
    corrections: [corr("e1", { outcome: "open" })],
    items: [],
    today: TODAY,
  });
  assert.equal(r.totals.corrections, 1);
  assert.equal(r.totals.open, 1);
  assert.equal(r.totals.selfFixRate, null);
});

test("buildJournalReport: drafts, transcription review and entries outside the window are left out", () => {
  const r = buildJournalReport({
    entries: [
      entry("in", "2026-12-28", "雨です。"),
      entry("draft", "2026-12-28", "雨です。", { status: "draft" }),
      entry("transcript", "2026-12-28", "雨です。", { status: "transcript_review" }),
      entry("old", "2026-11-01", "雨です。"),
    ],
    corrections: [corr("in"), corr("draft"), corr("old")],
    items: [],
    today: TODAY,
    windowDays: 30,
  });
  assert.deepEqual(
    r.errorRate.map((e) => e.id),
    ["in"],
  );
  assert.equal(r.totals.corrections, 1);
  assert.equal(r.from, "2026-11-30");
});

test("buildJournalReport: errors per 100 characters per entry, dismissed left out, oldest first", () => {
  const text20 = "雨が降りましたから、家で本を読みました。"; // 20 characters
  assert.equal(entryCharacters(text20), 20);
  const r = buildJournalReport({
    entries: [entry("b", "2026-12-28", text20), entry("a", "2026-12-20", `${text20}\n${text20}`)],
    corrections: [
      corr("b"),
      corr("b", { severity: "unnatural", outcome: "self-fixed", category: "word-choice" }),
      corr("b", { outcome: "dismissed" }),
      corr("a"),
    ],
    items: [],
    today: TODAY,
  });
  assert.deepEqual(
    r.errorRate.map((e) => [e.id, e.characters, e.corrections, e.per100]),
    [
      ["a", 40, 1, 2.5],
      ["b", 20, 2, 10],
    ],
  );
  assert.equal(r.totals.characters, 60);
  assert.equal(r.totals.corrections, 3);
  assert.equal(r.totals.dismissed, 1);
  assert.equal(r.totals.errorsPer100, 5);
  assert.equal(r.totals.selfFixed, 1);
  assert.equal(r.totals.revealed, 2);
  assert.equal(r.totals.selfFixRate, 1 / 3);
  assert.deepEqual(r.missesByCategory, [
    { category: "particle", n: 2, errors: 2, selfFixed: 0 },
    { category: "word-choice", n: 1, errors: 0, selfFixed: 1 },
  ]);
});

test("buildJournalReport: misses and used-well by item, with library headwords and unlinked tags by their text", () => {
  const r = buildJournalReport({
    entries: [
      entry("e1", "2026-12-27", "本は面白いでした。", {
        usedWell: [{ tags: [tag("読む", "item-yomu", "vocab")] }, { tags: [tag("読む", "item-yomu", "vocab")] }],
      }),
      entry("e2", "2026-12-28", "本は面白いでした。", { usedWell: [{ tags: [tag("読む", "item-yomu", "vocab")] }] }),
    ],
    corrections: [
      corr("e1", { tags: [tag("い-adj past", "item-ipast"), tag("い-adj past", "item-ipast")] }),
      corr("e2", { tags: [tag("い-adj past", "item-ipast"), tag("〜でした", null)] }),
      corr("e2", { tags: [tag("〜でした", null)] }),
      corr("e2", { outcome: "dismissed", tags: [tag("は", "item-wa")] }),
    ],
    items: [
      { id: "item-ipast", kind: "grammar", headword: "〜かった", reading: "" },
      { id: "item-yomu", kind: "vocab", headword: "読む", reading: "よむ" },
      { id: "item-wa", kind: "grammar", headword: "は", reading: "" },
    ],
    today: TODAY,
  });
  assert.deepEqual(r.missesByItem, [
    { itemId: "item-ipast", kind: "grammar", text: "〜かった", reading: null, n: 2, entries: 2 },
    { itemId: null, kind: "grammar", text: "〜でした", reading: null, n: 2, entries: 1 },
  ]);
  assert.deepEqual(r.usedWellByItem, [{ itemId: "item-yomu", kind: "vocab", text: "読む", reading: "よむ", n: 3, entries: 2 }]);
});

test("buildJournalReport: topItems caps the by-item lists", () => {
  const corrections = ["a", "b", "c"].map((x) => corr("e1", { tags: [tag(x, `item-${x}`)] }));
  const r = buildJournalReport({ entries: [entry("e1", TODAY, "あいう")], corrections, items: [], today: TODAY, topItems: 2 });
  assert.equal(r.missesByItem.length, 2);
});

// ---- Hindsight document -------------------------------------------------------------------------

const digestCorr = (position: number, extra: Partial<DigestCorrection> = {}): DigestCorrection => ({
  position,
  outcome: "revealed",
  severity: "error",
  category: "particle",
  explanation: "",
  tags: [],
  ...extra,
});

test("journalDigest: counts, categories, items and a summary from the explanations, dismissed left out", () => {
  const text = journalDigest(
    {
      entryDate: "2026-12-28",
      medium: "handwritten",
      surface: "claude-ai",
      closedAt: new Date("2026-12-29T02:00:00.000Z"), // 18:00 Pacific on Dec 28
      usedWell: [{ tags: [tag("読む", "item-yomu", "vocab")] }],
    },
    [
      digestCorr(1, { category: "conjugation", explanation: "Past of an い-adjective is 〜かった", tags: [tag("い-adj past", "item-ipast")] }),
      digestCorr(0, { outcome: "self-fixed", explanation: "Use で for where an action happens.", tags: [tag("で", null)] }),
      digestCorr(2, { outcome: "dismissed", category: "word-choice", explanation: "Wrongly flagged." }),
    ],
    [
      { id: "item-ipast", kind: "grammar", headword: "〜かった", reading: "" },
      { id: "item-yomu", kind: "vocab", headword: "読む", reading: "よむ" },
    ],
  );
  const lines = text.split("\n");
  assert.match(lines[0], /^Journal entry written 2026-12-28 \(handwritten, reviewed in a claude\.ai chat\), closed 2026-12-28\./);
  assert.equal(lines[1], "Corrections: 2 (2 errors, 0 unnatural); 1 self-fixed, 1 revealed; 1 dismissed as wrong.");
  assert.equal(lines[2], "Missed by category: conjugation 1, particle 1.");
  assert.equal(lines[3], "Items missed: 〜かった (grammar); で (grammar, unlinked).");
  assert.equal(lines[4], "Used well: 読む (vocab).");
  // Position order, not input order; the dismissed one's explanation is not there.
  assert.equal(lines[5], "Summary: particle: Use で for where an action happens. conjugation: Past of an い-adjective is 〜かった.");
  assert.ok(!text.includes("Wrongly flagged"));
});

test("journalDigest: an entry with no corrections says so and has no summary", () => {
  const text = journalDigest({ entryDate: "2026-12-28", medium: "typed", surface: "hub", closedAt: null, usedWell: [] }, [], []);
  assert.equal(text, "Journal entry written 2026-12-28 (typed, reviewed in the Hub). Free written production: evidence is exposure only, never accuracy.\nNo corrections.");
});

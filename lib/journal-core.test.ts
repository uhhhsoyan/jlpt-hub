import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anchorCorrections,
  assertTransition,
  buildJournalEvidence,
  canTranscribe,
  canTransition,
  circledWords,
  countCorrections,
  entryListText,
  entryDateFor,
  findOccurrence,
  firstLine,
  groupByMonth,
  isEditable,
  isOnFeed,
  isQueueable,
  isUnchangedRevision,
  journalStats,
  MAX_UNNATURAL,
  monthLabel,
  normalizeCategory,
  MAX_FLAG_ALTERNATIVES,
  parseRecheckResult,
  parseTranscribeResult,
  parseReviewResult,
  prepareCorrections,
  recheckOutcomes,
  segmentText,
  selfFixRate,
  toHint,
  transcriptSegments,
  weekStart,
  type CorrectionCounts,
} from "./journal-core.ts";
import {
  JOURNAL_STATUSES,
  type CorrectionOutcome,
  type JournalSeverity,
  type QuestionTag,
  type ReviewCorrection,
  type TranscriptFlag,
} from "./types.ts";

// Invented sentences only: the repo is public (docs/plans/10-journal.md, "Not doing").
const TEXT = "昨日は雨が降りましたから、家で本を読みました。本は面白いでした。";

const correction = (quote: string, occurrence = 0, extra: Partial<ReviewCorrection> = {}): ReviewCorrection => ({
  quote,
  occurrence,
  fix: "",
  fixReading: "",
  severity: "error",
  category: "other",
  hint: "Look again.",
  explanation: "",
  tags: [],
  ...extra,
});

// ---- dates ----------------------------------------------------------------------------------

test("entryDateFor: the learner's Pacific day, not the UTC one", () => {
  // 8 pm Pacific on Dec 28 is 04:00Z on Dec 29.
  assert.equal(entryDateFor(new Date("2026-12-29T04:00:00.000Z")), "2026-12-28");
  assert.equal(entryDateFor(new Date("2026-12-29T09:00:00.000Z")), "2026-12-29");
  // UTC midnight is still 4 pm the day before in Pacific (no bare-date rule here: it's a real instant).
  assert.equal(entryDateFor(new Date("2026-12-29T00:00:00.000Z")), "2026-12-28");
  // Summer time: 23:30 PDT on Jul 4 is 06:30Z on Jul 5.
  assert.equal(entryDateFor(new Date("2026-07-05T06:30:00.000Z")), "2026-07-04");
  assert.equal(entryDateFor(new Date("2026-12-29T04:00:00.000Z"), "Asia/Tokyo"), "2026-12-29");
});

test("weekStart: the Monday on or before", () => {
  assert.equal(weekStart("2026-12-28"), "2026-12-28"); // a Monday
  assert.equal(weekStart("2026-12-29"), "2026-12-28");
  assert.equal(weekStart("2027-01-03"), "2026-12-28"); // Sunday
  assert.equal(weekStart("2027-01-04"), "2027-01-04");
});

test("firstLine skips blank lines and clips long ones", () => {
  assert.equal(firstLine("\n\n  今日は寒い。\n二行目"), "今日は寒い。");
  assert.equal(firstLine("あいうえおかきくけこ", 5), "あいうえお…");
  assert.equal(firstLine(""), "");
});

test("groupByMonth keeps order and labels months", () => {
  const groups = groupByMonth([{ entryDate: "2026-12-29" }, { entryDate: "2026-12-02" }, { entryDate: "2026-11-30" }]);
  assert.deepEqual(
    groups.map((g) => [g.key, g.label, g.entries.length]),
    [
      ["2026-12", "December 2026", 2],
      ["2026-11", "November 2026", 1],
    ],
  );
  assert.equal(monthLabel("2027-01"), "January 2027");
});

// ---- anchoring --------------------------------------------------------------------------------

test("findOccurrence: quote + occurrence, non-overlapping, missing", () => {
  assert.equal(findOccurrence(TEXT, "本", 0), TEXT.indexOf("本"));
  assert.equal(findOccurrence(TEXT, "本", 1), TEXT.indexOf("本", TEXT.indexOf("本") + 1));
  assert.equal(findOccurrence(TEXT, "本", 2), -1);
  assert.equal(findOccurrence(TEXT, "猫", 0), -1);
  assert.equal(findOccurrence(TEXT, "", 0), -1);
  assert.equal(findOccurrence(TEXT, "本", -1), -1);
  assert.equal(findOccurrence(TEXT, "本", 0.5), -1);
  // Non-overlapping: "ああ" occurs once in "あああ", not twice.
  assert.equal(findOccurrence("あああ", "ああ", 0), 0);
  assert.equal(findOccurrence("あああ", "ああ", 1), -1);
});

test("anchorCorrections derives offsets, drops what does not anchor, orders by position", () => {
  const { anchored, dropped } = anchorCorrections(TEXT, [
    correction("面白いでした"),
    correction("から"),
    correction("本", 1),
    correction("猫が"), // not in the text
    correction("本", 5), // occurrence past the last one
  ]);
  assert.equal(dropped, 2);
  assert.deepEqual(
    anchored.map((c) => [c.quote, c.position, TEXT.slice(c.start, c.end)]),
    [
      ["から", 0, "から"],
      ["本", 1, "本"],
      ["面白いでした", 2, "面白いでした"],
    ],
  );
  const second本 = anchored.find((c) => c.quote === "本");
  assert.equal(second本?.start, TEXT.lastIndexOf("本"));
  assert.equal(second本?.end, TEXT.lastIndexOf("本") + 1);
});

test("anchorCorrections: repeated quotes at different occurrences both anchor; same start sorts by end", () => {
  const { anchored } = anchorCorrections(TEXT, [correction("本は面白い"), correction("本", 1), correction("本", 0)]);
  assert.deepEqual(
    anchored.map((c) => [c.start, c.end]),
    [
      [TEXT.indexOf("本"), TEXT.indexOf("本") + 1],
      [TEXT.lastIndexOf("本"), TEXT.lastIndexOf("本") + 1],
      [TEXT.lastIndexOf("本"), TEXT.lastIndexOf("本") + 5],
    ],
  );
  assert.deepEqual(anchored.map((c) => c.position), [0, 1, 2]);
});

test("prepareCorrections caps unnatural notes in the model's order and never caps errors", () => {
  const raw = [
    correction("昨日", 0, { severity: "unnatural" }),
    correction("雨", 0, { severity: "unnatural" }),
    correction("家", 0, { severity: "unnatural" }),
    correction("読み", 0, { severity: "unnatural" }), // 4th: over the cap
    correction("猫", 0, { severity: "unnatural" }), // does not anchor: dropped, does not use a slot
    correction("から"),
    correction("でした"),
  ];
  const out = prepareCorrections(TEXT, raw);
  assert.equal(out.dropped, 1);
  assert.equal(out.overCap, 1);
  assert.equal(out.corrections.filter((c) => c.severity === "unnatural").length, MAX_UNNATURAL);
  assert.equal(out.corrections.filter((c) => c.severity === "error").length, 2);
  assert.ok(!out.corrections.some((c) => c.quote === "読み"));
  assert.deepEqual(
    out.corrections.map((c) => c.position),
    out.corrections.map((_, i) => i),
  );
  assert.ok(out.corrections.every((c, i, all) => i === 0 || all[i - 1].start <= c.start));
  assert.ok(!("i" in out.corrections[0]));
});

test("normalizeCategory: kebab-case, bracketed quotes are gaps", () => {
  assert.equal(normalizeCategory("Word Choice"), "word-choice");
  assert.equal(normalizeCategory("word_order"), "word-order");
  assert.equal(normalizeCategory(""), "other");
  assert.equal(normalizeCategory("word-choice", "[umbrella]"), "gap");
  assert.equal(normalizeCategory("particle", "[a] は"), "particle");
});

// ---- status -------------------------------------------------------------------------------------

test("status transitions: the typed path is legal", () => {
  assert.equal(canTransition("draft", "hints"), true);
  assert.equal(canTransition("hints", "revealed"), true);
  assert.equal(canTransition("revealed", "closed"), true);
});

test("status transitions: skipping, going back and leaving closed are illegal", () => {
  assert.equal(canTransition("draft", "revealed"), false);
  assert.equal(canTransition("draft", "closed"), false);
  assert.equal(canTransition("hints", "closed"), false);
  assert.equal(canTransition("hints", "draft"), false);
  assert.equal(canTransition("revealed", "hints"), false);
  for (const to of JOURNAL_STATUSES) assert.equal(canTransition("closed", to), false);
  // transcript_review is handwritten only.
  assert.equal(canTransition("draft", "transcript_review"), false);
  assert.equal(canTransition("draft", "transcript_review", "handwritten"), true);
  assert.equal(canTransition("draft", "hints", "handwritten"), false);
  assert.equal(canTransition("transcript_review", "hints", "handwritten"), true);
  assert.throws(() => assertTransition("closed", "revealed"), /closed entry/);
  assert.doesNotThrow(() => assertTransition("hints", "revealed"));
});

test("only drafts are editable; drafts stay off the feed", () => {
  assert.deepEqual(
    JOURNAL_STATUSES.filter(isEditable),
    ["draft"],
  );
  assert.deepEqual(
    JOURNAL_STATUSES.filter(isOnFeed),
    ["hints", "revealed", "closed"],
  );
});

// ---- outcomes -----------------------------------------------------------------------------------

const row = (outcome: CorrectionOutcome, severity: JournalSeverity = "error") => ({ outcome, severity });

test("countCorrections leaves dismissed out of every count", () => {
  const c = countCorrections([
    row("self-fixed"),
    row("revealed"),
    row("revealed", "unnatural"),
    row("dismissed"),
    row("dismissed", "unnatural"),
    row("open", "unnatural"),
  ]);
  assert.deepEqual(c, { total: 4, errors: 2, unnatural: 2, open: 1, selfFixed: 1, revealed: 2, dismissed: 2 });
  assert.equal(selfFixRate(c), 1 / 3);
  assert.equal(selfFixRate(countCorrections([row("dismissed")])), null);
});

test("journalStats: this week's reviewed entries and the self-fix rate, drafts ignored", () => {
  const counts = (selfFixed: number, revealed: number): CorrectionCounts => ({
    total: selfFixed + revealed,
    errors: selfFixed + revealed,
    unnatural: 0,
    open: 0,
    selfFixed,
    revealed,
    dismissed: 0,
  });
  const s = journalStats(
    [
      { entryDate: "2026-12-29", status: "closed", counts: counts(2, 1) },
      { entryDate: "2026-12-28", status: "hints", counts: counts(0, 0) },
      { entryDate: "2026-12-29", status: "draft", counts: counts(5, 0) },
      { entryDate: "2026-12-27", status: "revealed", counts: counts(0, 1) }, // last week's Sunday
    ],
    "2026-12-29",
  );
  assert.deepEqual(s, { thisWeek: 2, selfFixed: 2, settled: 4, selfFixRate: 0.5 });
});

test("recheckOutcomes: fixed → self-fixed, other verdicts and skipped ones → revealed, settled ones untouched", () => {
  const out = recheckOutcomes(
    [
      { id: "a", position: 0, outcome: "open" },
      { id: "b", position: 1, outcome: "open" },
      { id: "c", position: 2, outcome: "open" },
      { id: "d", position: 3, outcome: "open" },
      { id: "e", position: 4, outcome: "dismissed" },
    ],
    [
      { position: 0, verdict: "fixed" },
      { position: 1, verdict: "changed-still-wrong" },
      { position: 2, verdict: "not-fixed" },
      { position: 4, verdict: "fixed" },
    ],
  );
  assert.deepEqual(Object.fromEntries(out), { a: "self-fixed", b: "revealed", c: "revealed", d: "revealed" });
});

test("isUnchangedRevision ignores whitespace and width only", () => {
  assert.equal(isUnchangedRevision(TEXT, `${TEXT}\n`), true);
  assert.equal(isUnchangedRevision("本を読みました。", "本を　読みました。"), true);
  assert.equal(isUnchangedRevision(TEXT, TEXT.replace("から", "ので")), false);
});

// ---- hints ----------------------------------------------------------------------------------------

test("toHint never carries the fix, its reading, the explanation or tags", () => {
  const stored = {
    id: "c1",
    entryId: "e1",
    position: 0,
    quote: "面白いでした",
    occurrence: 0,
    start: 26,
    end: 32,
    fix: "面白かったです",
    fixReading: "おもしろかったです",
    severity: "error" as const,
    category: "conjugation",
    hint: "い-adjectives take their own past form.",
    explanation: "Past of an い-adjective is 〜かった, not 〜いでした.",
    tags: [{ kind: "grammar" as const, text: "〜かった", itemId: null }],
    outcome: "open" as const,
  };
  const hint = toHint(stored);
  assert.deepEqual(Object.keys(hint).sort(), ["category", "end", "hint", "id", "quote", "severity", "start"]);
  const json = JSON.stringify(hint);
  assert.ok(!json.includes("面白かった"));
  assert.ok(!json.includes("おもしろかった"));
  assert.ok(!json.includes("〜かった"));
});

test("segmentText cuts at span boundaries and handles overlaps", () => {
  const segs = segmentText("あいうえお", [
    { id: "x", start: 1, end: 3, severity: "unnatural" },
    { id: "y", start: 2, end: 4, severity: "error" },
  ]);
  assert.deepEqual(
    segs.map((s) => [s.text, s.ids, s.severity]),
    [
      ["あ", [], null],
      ["い", ["x"], "unnatural"],
      ["う", ["x", "y"], "error"],
      ["え", ["y"], "error"],
      ["お", [], null],
    ],
  );
  assert.equal(segs.map((s) => s.text).join(""), "あいうえお");
  assert.deepEqual(segmentText("あい", [{ id: "z", start: 5, end: 9, severity: "error" }]).map((s) => s.text), ["あい"]);
  assert.deepEqual(segmentText("", []), []);
});

test("isQueueable: gaps and vocab-tagged corrections with a fix", () => {
  assert.equal(isQueueable({ category: "gap", fix: "傘", tags: [] }), true);
  assert.equal(isQueueable({ category: "word-choice", fix: "傘", tags: [{ kind: "vocab" }] }), true);
  assert.equal(isQueueable({ category: "particle", fix: "を", tags: [{ kind: "grammar" }] }), false);
  assert.equal(isQueueable({ category: "gap", fix: "  ", tags: [] }), false);
});

// ---- model results --------------------------------------------------------------------------------

const reviewFixture = () => ({
  corrections: [
    {
      quote: "面白いでした",
      occurrence: 0,
      fix: " 面白かったです ",
      fixReading: "おもしろかったです",
      severity: "error",
      category: "Conjugation",
      hint: " い-adjectives have their own past form. ",
      explanation: "Past of an い-adjective is 〜かった.",
      tags: [
        { kind: "grammar", text: " 〜かった " },
        { kind: "bogus", text: "x" },
        { kind: "vocab", text: "" },
      ],
    },
    {
      quote: "[umbrella]",
      occurrence: 0,
      fix: "傘",
      fixReading: "かさ",
      severity: "error",
      category: "word-choice",
      hint: "The word for what keeps rain off.",
      explanation: "傘 (かさ) is umbrella.",
      tags: [{ kind: "vocab", text: "傘" }],
    },
  ],
  naturalText: "昨日は雨が降ったので、家で本を読みました。",
  naturalReading: "きのうはあめがふったので、いえでほんをよみました。",
  gloss: "It rained yesterday, so I read a book at home.",
  naturalNotes: "",
  usedWell: [
    { quote: "家で本を読みました", occurrence: 0, note: "Clean で for place of action.", tags: [{ kind: "grammar", text: "で" }] },
    { quote: "a", occurrence: 0, note: "b", tags: [] },
    { quote: "c", occurrence: 0, note: "d", tags: [] },
    { quote: "e", occurrence: 0, note: "f", tags: [] },
  ],
  overall: "  A clear entry. Look again at past forms.  ",
});

test("parseReviewResult trims text but not quotes, normalizes categories, drops bad tags, caps used-well", () => {
  const r = parseReviewResult(reviewFixture());
  assert.equal(r.corrections[0].quote, "面白いでした");
  assert.equal(r.corrections[0].fix, "面白かったです");
  assert.equal(r.corrections[0].category, "conjugation");
  assert.equal(r.corrections[0].hint, "い-adjectives have their own past form.");
  assert.deepEqual(r.corrections[0].tags, [{ kind: "grammar", text: "〜かった" }]);
  assert.equal(r.corrections[1].category, "gap");
  assert.equal(r.usedWell.length, 3);
  assert.deepEqual(r.usedWell[0], { quote: "家で本を読みました", occurrence: 0, note: "Clean で for place of action.", tags: [{ kind: "grammar", text: "で" }] });
  assert.equal(r.overall, "A clear entry. Look again at past forms.");
});

test("parseReviewResult (v2): used-well quotes stay exact, occurrence and overall are required", () => {
  const spaced = reviewFixture();
  spaced.usedWell[0].quote = " 家で";
  assert.equal(parseReviewResult(spaced).usedWell[0].quote, " 家で");
  const noOverall = reviewFixture() as unknown as Record<string, unknown>;
  delete noOverall.overall;
  assert.throws(() => parseReviewResult(noOverall), /missing "overall"/);
  const badOcc = reviewFixture() as unknown as { usedWell: Record<string, unknown>[] };
  badOcc.usedWell[0].occurrence = 1.5;
  assert.throws(() => parseReviewResult(badOcc), /used-well note 1 has a non-integer occurrence/);
  const empty = reviewFixture();
  empty.usedWell = [{ quote: "  ", occurrence: 0, note: "", tags: [] }];
  assert.equal(parseReviewResult(empty).usedWell.length, 0);
});

test("parseReviewResult rejects a malformed result", () => {
  assert.throws(() => parseReviewResult(null), /not an object/);
  assert.throws(() => parseReviewResult({ ...reviewFixture(), corrections: "x" }), /non-list "corrections"/);
  const badSeverity = reviewFixture();
  badSeverity.corrections[0].severity = "minor";
  assert.throws(() => parseReviewResult(badSeverity), /unknown severity/);
  const badOccurrence = reviewFixture() as unknown as { corrections: Record<string, unknown>[] };
  badOccurrence.corrections[0].occurrence = "0";
  assert.throws(() => parseReviewResult(badOccurrence), /non-integer occurrence/);
  const noNatural = { ...reviewFixture(), naturalText: "  " };
  assert.throws(() => parseReviewResult(noNatural), /no natural version/);
  const { gloss: _gloss, ...noGloss } = reviewFixture();
  void _gloss;
  assert.throws(() => parseReviewResult(noGloss), /missing "gloss"/);
});

test("parseRecheckResult keeps verdicts for asked positions only, first wins", () => {
  const r = parseRecheckResult(
    {
      verdicts: [
        { position: 0, verdict: "fixed" },
        { position: 0, verdict: "not-fixed" },
        { position: 7, verdict: "fixed" },
        { position: 1, verdict: "changed-still-wrong" },
      ],
      newErrors: [
        { quote: "読みまた", note: " Missing し: 読みました. " },
        { quote: "x", note: "" },
      ],
    },
    [0, 1, 2],
  );
  assert.deepEqual(r.verdicts, [
    { position: 0, verdict: "fixed" },
    { position: 1, verdict: "changed-still-wrong" },
  ]);
  assert.deepEqual(r.newErrors, [{ quote: "読みまた", note: "Missing し: 読みました." }]);
  assert.throws(() => parseRecheckResult({ verdicts: [{ position: 0, verdict: "maybe" }], newErrors: [] }, [0]), /unknown verdict/);
});

// ---- Handwritten ---------------------------------------------------------------------------------

// Invented page: a wrong particle and a circled kana word, as a learner might write them.
const PAGE = "きのう、こうえんに[walk]しました。\nとしょかんでほんを　かりました。\n友だちと話しした。";

test("status transitions: the handwritten path goes through transcription review", () => {
  assert.equal(canTransition("draft", "transcript_review", "handwritten"), true);
  assert.equal(canTransition("transcript_review", "hints", "handwritten"), true);
  assert.equal(canTransition("hints", "revealed", "handwritten"), true);
  assert.equal(canTransition("revealed", "closed", "handwritten"), true);
  // No shortcuts and no going back.
  assert.equal(canTransition("draft", "hints", "handwritten"), false);
  assert.equal(canTransition("transcript_review", "draft", "handwritten"), false);
  assert.equal(canTransition("transcript_review", "revealed", "handwritten"), false);
  assert.equal(canTransition("hints", "transcript_review", "handwritten"), false);
  // A typed entry never enters or leaves transcription review.
  assert.equal(canTransition("transcript_review", "hints", "typed"), false);
  assert.throws(() => assertTransition("hints", "transcript_review", "handwritten"), /Reload the page/);
  assert.throws(() => assertTransition("draft", "hints", "handwritten"), /draft/);
});

test("canTranscribe: handwritten drafts and transcription review only", () => {
  assert.equal(canTranscribe("draft", "handwritten"), true);
  assert.equal(canTranscribe("transcript_review", "handwritten"), true);
  for (const st of ["hints", "revealed", "closed"] as const) assert.equal(canTranscribe(st, "handwritten"), false, st);
  for (const st of JOURNAL_STATUSES) assert.equal(canTranscribe(st, "typed"), false, st);
});

test("entryListText: transcript before confirmation, original text after", () => {
  const base = { originalText: "確認した文", transcriptRaw: "読み取った文" };
  assert.equal(entryListText({ ...base, medium: "handwritten", status: "draft", transcriptRaw: null }), "");
  assert.equal(entryListText({ ...base, medium: "handwritten", status: "draft" }), "読み取った文");
  assert.equal(entryListText({ ...base, medium: "handwritten", status: "transcript_review" }), "読み取った文");
  for (const st of ["hints", "revealed", "closed"] as const) {
    assert.equal(entryListText({ ...base, medium: "handwritten", status: st }), "確認した文", st);
  }
  assert.equal(entryListText({ ...base, medium: "typed", status: "draft" }), "確認した文");
  assert.equal(entryListText({ ...base, medium: "typed", status: "hints" }), "確認した文");
});

test("parseTranscribeResult keeps the text as written, line breaks and brackets included", () => {
  const r = parseTranscribeResult({ text: `\r\n${PAGE.replace(/\n/g, "\r\n")}  \n`, flags: [] });
  assert.equal(r.text, PAGE);
  assert.equal(r.text.split("\n").length, 3);
  assert.ok(r.text.includes("[walk]"));
  assert.deepEqual(r.flags, []);
});

test("parseTranscribeResult: flags anchored in the text, deduped, circled ones without alternatives", () => {
  const r = parseTranscribeResult({
    text: PAGE,
    flags: [
      { quote: "話しした", alternatives: ["話した", " 話した ", "話しした", "", 3], note: " the し may be a stray stroke ", kind: "uncertain" },
      { quote: "としょかん", alternatives: ["図書館"], note: "circled", kind: "circled" },
      { quote: "としょかん", alternatives: [], note: "again", kind: "circled" },
      { quote: "図書館", alternatives: [], note: "not on the page", kind: "circled" },
      { quote: "   ", alternatives: [], note: "blank", kind: "uncertain" },
      { quote: "友", alternatives: ["反", "支", "左", "右", "有"], note: "", kind: "uncertain" },
    ],
  });
  assert.deepEqual(r.flags, [
    { quote: "話しした", alternatives: ["話した"], note: "the し may be a stray stroke", kind: "uncertain" },
    { quote: "としょかん", alternatives: [], note: "circled", kind: "circled" },
    { quote: "友", alternatives: ["反", "支", "左", "右"].slice(0, MAX_FLAG_ALTERNATIVES), note: "", kind: "uncertain" },
  ]);
});

test("parseTranscribeResult rejects a malformed or empty result", () => {
  assert.throws(() => parseTranscribeResult(null), /not an object/);
  assert.throws(() => parseTranscribeResult({ flags: [] }), /missing "text"/);
  assert.throws(() => parseTranscribeResult({ text: "  \n ", flags: [] }), /empty/);
  assert.throws(() => parseTranscribeResult({ text: PAGE }), /missing "flags"/);
  assert.throws(() => parseTranscribeResult({ text: PAGE, flags: ["x"] }), /not an object/);
  assert.throws(() => parseTranscribeResult({ text: PAGE, flags: [{ quote: "友", alternatives: [], note: "", kind: "guess" }] }), /unknown kind/);
});

test("circledWords: circled flags still in the confirmed text, once each", () => {
  const flags: TranscriptFlag[] = [
    { quote: "としょかん", alternatives: [], note: "", kind: "circled" },
    { quote: "話しした", alternatives: ["話した"], note: "", kind: "uncertain" },
    { quote: "こうえん", alternatives: [], note: "", kind: "circled" },
    { quote: "としょかん", alternatives: [], note: "", kind: "circled" },
  ];
  assert.deepEqual(circledWords(PAGE, flags), ["としょかん", "こうえん"]);
  // He wrote the kanji while confirming: that word is no longer asked about.
  assert.deepEqual(circledWords(PAGE.replace("こうえん", "公園"), flags), ["としょかん"]);
  assert.deepEqual(circledWords(PAGE, null), []);
});

test("transcriptSegments marks the first occurrence of each uncertain quote only", () => {
  const text = "ほんをよみました。ほんはおもしろかった。";
  const flags: TranscriptFlag[] = [
    { quote: "よみ", alternatives: ["のみ"], note: "", kind: "uncertain" },
    { quote: "ほん", alternatives: [], note: "", kind: "circled" },
    { quote: "おもしろ", alternatives: [], note: "", kind: "uncertain" },
    { quote: "ない", alternatives: [], note: "", kind: "uncertain" },
  ];
  const segs = transcriptSegments(text, flags);
  assert.equal(segs.map((x) => x.text).join(""), text);
  assert.deepEqual(
    segs.filter((x) => x.flags.length > 0).map((x) => [x.text, x.flags]),
    [
      ["よみ", [0]],
      ["おもしろ", [2]],
    ],
  );
  assert.deepEqual(transcriptSegments(text, []), [{ text, flags: [] }]);
});

test("prepareCorrections never caps kanji-recall notes for circled words", () => {
  const text = "あめ、かさ、くつ、ほん、いえ。";
  const recall = ["あめ", "かさ", "くつ", "ほん"].map((q) => correction(q, 0, { severity: "unnatural", category: "kanji-recall" }));
  const others = Array.from({ length: MAX_UNNATURAL + 1 }, () => correction("いえ", 0, { severity: "unnatural", category: "word-choice" }));
  const { corrections, overCap } = prepareCorrections(text, [...recall, ...others]);
  assert.equal(corrections.filter((c) => c.category === "kanji-recall").length, 4);
  assert.equal(corrections.filter((c) => c.category === "word-choice").length, MAX_UNNATURAL);
  assert.equal(overCap, 1);
});

// ---- evidence -------------------------------------------------------------------------------

const tag = (text: string, itemId: string | null, kind: QuestionTag["kind"] = "grammar"): QuestionTag => ({ kind, text, itemId });
const TAKEN = new Date("2026-12-20T03:00:00.000Z");
const evidenceEntry = (usedWell: { quote: string; note: string; tags: QuestionTag[] }[] = []) => ({ id: "entry-1", takenAt: TAKEN, usedWell });

test("buildJournalEvidence: one exposure row per resolved tag, dated when the entry was written", () => {
  const rows = buildJournalEvidence(evidenceEntry(), [{ id: "c1", outcome: "revealed", tags: [tag("〜から", "item-kara")] }]);
  assert.deepEqual(rows, [
    {
      itemId: "item-kara",
      source: "journal",
      kind: "exposure",
      correct: false,
      occurredAt: TAKEN,
      meta: { entryId: "entry-1", correctionId: "c1", production: true },
    },
  ]);
});

test("buildJournalEvidence: dismissed corrections and unresolved tags write nothing", () => {
  const rows = buildJournalEvidence(evidenceEntry(), [
    { id: "c1", outcome: "dismissed", tags: [tag("〜から", "item-kara")] },
    { id: "c2", outcome: "revealed", tags: [tag("〜ので", null)] },
    { id: "c3", outcome: "self-fixed", tags: [] },
    { id: "c4", outcome: "open", tags: null },
  ]);
  assert.deepEqual(rows, []);
});

test("buildJournalEvidence: every non-dismissed outcome counts, kanji-recall like any other", () => {
  const rows = buildJournalEvidence(evidenceEntry(), [
    { id: "c1", outcome: "self-fixed", tags: [tag("雨", "item-ame", "vocab")] },
    { id: "c2", outcome: "revealed", tags: [tag("読む", "item-yomu", "vocab")] },
    { id: "c3", outcome: "open", tags: [tag("〜てしまう", "item-teshimau")] },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.meta.correctionId, r.itemId, r.correct]),
    [
      ["c1", "item-ame", false],
      ["c2", "item-yomu", false],
      ["c3", "item-teshimau", false],
    ],
  );
});

test("buildJournalEvidence: a two-tag correction (needed and produced) writes one row per resolved tag, each item once", () => {
  const rows = buildJournalEvidence(evidenceEntry(), [
    { id: "c1", outcome: "revealed", tags: [tag("〜はず", "item-hazu"), tag("〜つもり", "item-tsumori"), tag("〜はず", "item-hazu"), tag("〜べき", null)] },
  ]);
  assert.deepEqual(
    rows.map((r) => r.itemId),
    ["item-hazu", "item-tsumori"],
  );
  assert.ok(rows.every((r) => r.meta.correctionId === "c1" && r.meta.entryId === "entry-1"));
});

test("buildJournalEvidence: used-well tags write correct: true rows marked usedWell, with no correction id", () => {
  const rows = buildJournalEvidence(
    evidenceEntry([
      { quote: "読みました", note: "Past polite form.", tags: [tag("読む", "item-yomu", "vocab"), tag("〜ました", null)] },
      { quote: "から", note: "Reason clause.", tags: [tag("から（理由）", "item-kara")] },
    ]),
    [],
  );
  assert.deepEqual(
    rows.map((r) => [r.itemId, r.correct, r.meta]),
    [
      ["item-yomu", true, { entryId: "entry-1", production: true, usedWell: true }],
      ["item-kara", true, { entryId: "entry-1", production: true, usedWell: true }],
    ],
  );
});

test("buildJournalEvidence: every row carries the entry id, the key closeEntry deletes by", () => {
  const rows = buildJournalEvidence(evidenceEntry([{ quote: "家", note: "", tags: [tag("家", "item-ie", "vocab")] }]), [
    { id: "c1", outcome: "revealed", tags: [tag("〜から", "item-kara")] },
  ]);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.source === "journal" && r.kind === "exposure" && r.meta.entryId === "entry-1" && r.meta.production === true));
});

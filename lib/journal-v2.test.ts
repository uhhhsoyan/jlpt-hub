import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allSettled,
  anchorWithContext,
  applyAttempts,
  attemptInContext,
  buildJournalEvidence,
  calendarWeeks,
  canDismissCorrection,
  canWorkOnCorrection,
  categoryLabelJa,
  cleanAttempt,
  cleanSearch,
  CONTEXT_CHARS,
  daysAgoLabel,
  daysBetween,
  decodeRailCursor,
  encodeRailCursor,
  findByContext,
  isUnchangedAttempt,
  jaMonthLabel,
  japaneseWeekday,
  likePattern,
  markSegments,
  mergeMonthGroups,
  orderMarginNotes,
  pageCounts,
  pageDate,
  parseMonthKey,
  parseRecheckResult,
  parseReviewResult,
  preparePraise,
  railMarks,
  recheckOutcomes,
  recheckUserMessage,
  resolveNoteAnchor,
  resurfaceDays,
  resurfaceSentence,
  sentenceAt,
  shiftDay,
  shiftMonth,
  splitSentences,
  statusAfterReview,
  statusAfterSettling,
  todayEntryDate,
  toMarginCorrection,
  toMarginPraise,
  traditionalMonthName,
  type MarginNote,
} from "./journal-core.ts";
import { RECHECK_SCHEMA, REVIEW_SCHEMA } from "./journal-schemas.ts";
import type { CorrectionOutcome, QuestionTag } from "./types.ts";

// Invented sentences only: the repo is public.
const TEXT = "昨日は雨が降りましたから、家で本を読みました。本は面白いでした。\n明日は晴れるといいです。";

// ---- anchoring with context ---------------------------------------------------------------------

test("anchorWithContext: offsets plus up to 16 characters each side", () => {
  const a = anchorWithContext(TEXT, "面白いでした", 0);
  assert.ok(a);
  assert.equal(TEXT.slice(a.start, a.end), "面白いでした");
  assert.equal(a.prefix, TEXT.slice(a.start - CONTEXT_CHARS, a.start));
  assert.equal(a.suffix, TEXT.slice(a.end, a.end + CONTEXT_CHARS));
  const first = anchorWithContext(TEXT, "昨日", 0);
  assert.equal(first?.prefix, "");
  const second = anchorWithContext(TEXT, "本", 1);
  assert.equal(second?.start, TEXT.indexOf("本は"));
  assert.equal(anchorWithContext(TEXT, "猫", 0), null);
  assert.equal(anchorWithContext(TEXT, "本", 2), null);
});

test("anchorWithContext never cuts a surrogate pair in the context", () => {
  // 𠮷 is two UTF-16 code units; put it right at the edge of the prefix window.
  const text = `𠮷${"あ".repeat(CONTEXT_CHARS - 1)}ここ`;
  const a = anchorWithContext(text, "ここ", 0);
  assert.ok(a);
  assert.ok(!/^[\udc00-\udfff]/.test(a.prefix));
  const tail = `ここ${"あ".repeat(CONTEXT_CHARS - 1)}𠮷`;
  const b = anchorWithContext(tail, "ここ", 0);
  assert.ok(b && !/[\ud800-\udbff]$/.test(b.suffix));
});

test("findByContext prefers the occurrence whose context matches", () => {
  const text = "本を読みました。本を買いました。";
  const second = anchorWithContext(text, "本を", 1)!;
  assert.deepEqual(findByContext(text, "本を", second.prefix, second.suffix), { start: second.start, end: second.end, exact: true });
  // No context: the first occurrence.
  assert.deepEqual(findByContext(text, "本を"), { start: 0, end: 2, exact: true });
});

test("findByContext falls back to the context when the quote is gone, else orphan", () => {
  const original = "昨日は雨が降りましたから、家にいました。";
  const a = anchorWithContext(original, "降りましたから", 0)!;
  const edited = "昨日は雨が降ったので、家にいました。";
  const found = findByContext(edited, "降りましたから", a.prefix, a.suffix);
  assert.ok(found && !found.exact);
  assert.equal(edited.slice(found.start, found.end), "降ったので");
  assert.equal(findByContext("まったく別の文です。", "降りましたから", a.prefix, a.suffix), null);
  assert.equal(findByContext(TEXT, "猫", "", ""), null);
});

test("resolveNoteAnchor: stored offsets when they still hold the quote, else re-found, else null", () => {
  const a = anchorWithContext(TEXT, "家で", 0)!;
  const note = { quote: "家で", prefix: a.prefix, suffix: a.suffix, start: a.start, end: a.end };
  assert.deepEqual(resolveNoteAnchor(TEXT, note), { start: a.start, end: a.end });
  assert.deepEqual(resolveNoteAnchor(TEXT, { ...note, start: 0, end: 2 }), { start: a.start, end: a.end });
  assert.deepEqual(resolveNoteAnchor(TEXT, { ...note, start: null, end: null }), { start: a.start, end: a.end });
  assert.equal(resolveNoteAnchor("関係ない文。", { ...note, prefix: "", suffix: "" }), null);
});

// ---- sentences ------------------------------------------------------------------------------------

test("splitSentences: on 。！？ and line breaks, with offsets", () => {
  const s = splitSentences(TEXT);
  assert.deepEqual(
    s.map((x) => x.text),
    ["昨日は雨が降りましたから、家で本を読みました。", "本は面白いでした。", "明日は晴れるといいです。"],
  );
  for (const x of s) assert.equal(TEXT.slice(x.start, x.end), x.text);
  assert.deepEqual(splitSentences("すごい！本当？うん").map((x) => x.text), ["すごい！", "本当？", "うん"]);
  assert.deepEqual(splitSentences("えっ！？そう。").map((x) => x.text), ["えっ！？", "そう。"]);
  assert.deepEqual(splitSentences("  \n\n　"), []);
  assert.deepEqual(splitSentences("終わりなし").map((x) => x.text), ["終わりなし"]);
});

test("splitSentences keeps a quotation whole and trims whitespace", () => {
  assert.deepEqual(splitSentences("友達は「はい。行きます。」と言いました。次。").map((x) => x.text), ["友達は「はい。行きます。」と言いました。", "次。"]);
  const t = "一つ目。　二つ目。";
  const s = splitSentences(t);
  assert.deepEqual(s.map((x) => x.text), ["一つ目。", "二つ目。"]);
  assert.equal(s[1].start, t.indexOf("二"));
});

test("sentenceAt finds the sentence around an offset", () => {
  assert.equal(sentenceAt(TEXT, TEXT.indexOf("面白"))?.text, "本は面白いでした。");
  assert.equal(sentenceAt(TEXT, TEXT.indexOf("\n")), null);
});

// ---- attempts --------------------------------------------------------------------------------------

const span = (quote: string, attempt: string | null, outcome: CorrectionOutcome = "open", occurrence = 0) => {
  const a = anchorWithContext(TEXT, quote, occurrence)!;
  return { start: a.start, end: a.end, attempt, outcome };
};

test("applyAttempts derives revised_text from the attempts, left to right", () => {
  const out = applyAttempts(TEXT, [span("面白いでした", "面白かったです"), span("から", "ので")]);
  assert.equal(out, TEXT.replace("から", "ので").replace("面白いでした", "面白かったです"));
  // Empty attempt deletes; no attempt keeps the original words; dismissed ignored.
  assert.equal(applyAttempts(TEXT, [span("から", ""), span("家で", null), span("本", "ほん", "dismissed")]), TEXT.replace("から", ""));
  assert.equal(applyAttempts(TEXT, [span("家で", null)]), null);
  assert.equal(applyAttempts(TEXT, []), null);
});

test("applyAttempts skips an attempt that overlaps one already applied", () => {
  const out = applyAttempts(TEXT, [span("面白いでした", "面白かったです"), span("いでした", "くなかった")]);
  assert.equal(out, TEXT.replace("面白いでした", "面白かったです"));
});

test("cleanAttempt and isUnchangedAttempt", () => {
  assert.equal(cleanAttempt("  面白かった\nです "), "面白かったです");
  assert.ok(isUnchangedAttempt("面白いでした", " 面白いでした "));
  assert.ok(isUnchangedAttempt("ＡＢ", "AB"));
  assert.ok(!isUnchangedAttempt("面白いでした", "面白かったです"));
});

test("attemptInContext shows the sentence before and after", () => {
  const c = span("面白いでした", null);
  assert.deepEqual(attemptInContext(TEXT, c, "面白かったです"), { before: "本は面白いでした。", after: "本は面白かったです。" });
});

test("recheckUserMessage lists attempts and sends <revised> only on the final check", () => {
  const a = anchorWithContext(TEXT, "面白いでした", 0)!;
  const note = { position: 2, quote: "面白いでした", start: a.start, end: a.end, fix: "面白かったです", explanation: "い-adjective past.", attempt: "面白かったです" };
  const msg = recheckUserMessage(TEXT, [note], null);
  assert.match(msg, /2\. "面白いでした" → "面白かったです"\. い-adjective past\./);
  assert.match(msg, /his attempt: "面白かったです"/);
  assert.match(msg, /sentence with his attempt: 本は面白かったです。/);
  assert.doesNotMatch(msg, /<revised>/);
  assert.match(recheckUserMessage(TEXT, [{ ...note, attempt: "" }], "改訂"), /he deleted the words[\s\S]*<revised>\n改訂\n<\/revised>/);
});

// ---- status -----------------------------------------------------------------------------------------

test("status rule: hints → revealed once nothing is open", () => {
  assert.equal(statusAfterSettling("hints", [{ outcome: "self-fixed" }, { outcome: "revealed" }, { outcome: "dismissed" }]), "revealed");
  assert.equal(statusAfterSettling("hints", [{ outcome: "self-fixed" }, { outcome: "open" }]), "hints");
  assert.equal(statusAfterSettling("draft", []), "draft");
  assert.equal(statusAfterSettling("closed", []), "closed");
  assert.equal(statusAfterSettling("hints", []), "revealed");
  assert.ok(allSettled([]));
  assert.equal(statusAfterReview(0), "revealed");
  assert.equal(statusAfterReview(2), "hints");
});

test("per-note work needs hints + open; dismiss needs a settled note on an open entry", () => {
  assert.ok(canWorkOnCorrection("hints", "open"));
  assert.ok(!canWorkOnCorrection("hints", "revealed"));
  assert.ok(!canWorkOnCorrection("revealed", "open"));
  assert.ok(canDismissCorrection("hints", "revealed"));
  assert.ok(canDismissCorrection("revealed", "self-fixed"));
  assert.ok(canDismissCorrection("revealed", "dismissed"));
  assert.ok(!canDismissCorrection("hints", "open"));
  assert.ok(!canDismissCorrection("closed", "revealed"));
});

test("recheckOutcomes on a subset: fixed → self-fixed, a skipped or unchanged one → revealed", () => {
  const out = recheckOutcomes(
    [
      { id: "a", position: 0, outcome: "open" },
      { id: "b", position: 3, outcome: "open" },
    ],
    [{ position: 0, verdict: "fixed" }],
  );
  assert.deepEqual([...out], [["a", "self-fixed"], ["b", "revealed"]]);
});

// ---- praise -------------------------------------------------------------------------------------------

test("preparePraise anchors used-well notes, drops and counts the unanchored, dedupes, keeps the source index", () => {
  const { praise, dropped } = preparePraise(TEXT, [
    { quote: "本は", occurrence: 0, note: "b", tags: [] },
    { quote: "猫", occurrence: 0, note: "gone", tags: [] },
    { quote: "家で本を読みました", occurrence: 0, note: "a", tags: [{ kind: "grammar", text: "で" }] },
    { quote: "本は", occurrence: 0, note: "again", tags: [] },
  ]);
  assert.equal(dropped, 1);
  assert.deepEqual(praise.map((p) => [p.quote, p.source]), [["家で本を読みました", 2], ["本は", 0]]);
  assert.equal(TEXT.slice(praise[0].start, praise[0].end), "家で本を読みました");
  assert.equal(praise[0].prefix, TEXT.slice(Math.max(0, praise[0].start - CONTEXT_CHARS), praise[0].start));
});

// ---- dates ----------------------------------------------------------------------------------------------

test("pageDate: the Hobonichi header pieces", () => {
  assert.deepEqual(pageDate("2026-12-31"), {
    monthDay: "12月31日",
    weekday: "木曜日",
    weekdayShort: "木",
    year: "2026年",
    traditional: "師走",
    english: "Dec 31",
    day: 31,
    weekdayIndex: 4,
  });
  assert.equal(pageDate("2027-01-03").weekday, "日曜日");
  assert.equal(japaneseWeekday("2026-12-28", "short"), "月");
});

test("traditionalMonthName covers the twelve months", () => {
  assert.deepEqual(
    Array.from({ length: 12 }, (_, i) => traditionalMonthName(i + 1)),
    ["睦月", "如月", "弥生", "卯月", "皐月", "水無月", "文月", "葉月", "長月", "神無月", "霜月", "師走"],
  );
  assert.equal(traditionalMonthName(0), "");
  assert.equal(traditionalMonthName(13), "");
  assert.equal(jaMonthLabel("2026-11"), "2026年11月 · 霜月");
  assert.equal(jaMonthLabel("2026-12", false), "12月 · 師走");
});

test("todayEntryDate is the learner's day", () => {
  assert.equal(todayEntryDate(new Date("2027-01-01T05:00:00.000Z")), "2026-12-31");
  assert.equal(todayEntryDate(new Date("2027-01-01T05:00:00.000Z"), "Asia/Tokyo"), "2027-01-01");
});

test("day and month arithmetic", () => {
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDay("2026-03-01", -1), "2026-02-28");
  assert.equal(daysBetween("2026-12-01", "2026-12-31"), 30);
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-05", -17), "2024-12");
  assert.equal(parseMonthKey("2026-12"), "2026-12");
  assert.equal(parseMonthKey("2026-13"), null);
  assert.equal(parseMonthKey("2026-1"), null);
  assert.equal(parseMonthKey(202612), null);
});

test("calendarWeeks: Monday-first weeks with blanks outside the month", () => {
  const dec = calendarWeeks("2026-12"); // Dec 1 2026 is a Tuesday
  assert.equal(dec.length, 5);
  assert.deepEqual(dec[0].slice(0, 2), [null, "2026-12-01"]);
  assert.equal(dec[4][3], "2026-12-31");
  assert.deepEqual(dec[4].slice(4), [null, null, null]);
  const feb = calendarWeeks("2027-02"); // starts on a Monday, 28 days
  assert.equal(feb.length, 4);
  assert.equal(feb[0][0], "2027-02-01");
  assert.equal(feb[3][6], "2027-02-28");
  for (const w of [...dec, ...feb]) assert.equal(w.length, 7);
});

// ---- resurfacing ----------------------------------------------------------------------------------------

test("resurfacing: 30 then 7 days back; the first real sentence, clipped", () => {
  assert.deepEqual(resurfaceDays("2026-12-31"), ["2026-12-01", "2026-12-24"]);
  assert.equal(daysAgoLabel(30), "30日前のあなた");
  assert.equal(resurfaceSentence("はい。昨日は雨が降りました。"), "昨日は雨が降りました。");
  assert.equal(resurfaceSentence("うん"), "うん");
  assert.equal(resurfaceSentence(""), null);
  assert.equal(resurfaceSentence("あ".repeat(70), 10), `${"あ".repeat(10)}…`);
});

// ---- the rail ---------------------------------------------------------------------------------------------

test("rail cursor round-trips with microseconds, rejects junk", () => {
  const id = "0b7e3f0a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
  const raw = encodeRailCursor({ entryDate: "2026-12-31", createdAt: "2026-12-31T10:11:12.123456Z", id });
  assert.deepEqual(decodeRailCursor(raw), { entryDate: "2026-12-31", createdAt: "2026-12-31T10:11:12.123456Z", id });
  assert.equal(decodeRailCursor(encodeRailCursor({ entryDate: "2026-12-31", createdAt: new Date("2026-12-31T10:11:12.123Z"), id }))?.createdAt, "2026-12-31T10:11:12.123Z");
  assert.equal(decodeRailCursor("2026-12-31_nope_x"), null);
  assert.equal(decodeRailCursor(42), null);
  assert.equal(decodeRailCursor(`2026-12-31_2026-12-31T10:11:12Z_${id}; drop`), null);
});

test("search: trimmed, capped, and matched literally", () => {
  assert.equal(cleanSearch("  雨  "), "雨");
  assert.equal(cleanSearch("   "), null);
  assert.equal(cleanSearch(undefined), null);
  assert.equal(cleanSearch("あ".repeat(150))?.length, 100);
  assert.equal(likePattern("100%_ok\\"), "%100\\%\\_ok\\\\%");
});

test("railMarks: 間違いなし only for a reviewed entry with no corrections", () => {
  assert.deepEqual(railMarks("revealed", { corrections: 0, praise: 1, selfFixed: 0 }), { shu: 0, hanamaru: 1, fixed: 0, clean: true, reviewed: true });
  assert.equal(railMarks("draft", { corrections: 0, praise: 0, selfFixed: 0 }).clean, false);
  assert.equal(railMarks("hints", { corrections: 3, praise: 0, selfFixed: 0 }).clean, false);
});

test("mergeMonthGroups joins the seam between two pages", () => {
  const a = [{ key: "2026-12", label: "", entries: [1, 2] }];
  const b = [
    { key: "2026-12", label: "", entries: [3] },
    { key: "2026-11", label: "", entries: [4] },
  ];
  assert.deepEqual(mergeMonthGroups(a, b).map((g) => [g.key, g.entries]), [["2026-12", [1, 2, 3]], ["2026-11", [4]]]);
  assert.deepEqual(mergeMonthGroups([], b), b);
  assert.deepEqual(mergeMonthGroups(a, [{ key: "2026-10", label: "", entries: [9] }]).length, 2);
});

// ---- margin notes --------------------------------------------------------------------------------------------

const row = (outcome: CorrectionOutcome) => ({
  id: "c1",
  position: 0,
  quote: "面白いでした",
  start: 0,
  end: 6,
  severity: "error" as const,
  category: "conjugation",
  hint: "Past of an い-adjective.",
  outcome,
  attempt: null,
  confidence: null,
  fix: "面白かったです",
  fixReading: "おもしろかったです",
  explanation: "い-adjectives conjugate themselves.",
  tags: [{ kind: "grammar" as const, text: "〜かった", itemId: "item-1" }],
  source: "ai",
  secret: "never",
});

test("toMarginCorrection: an open note carries no fix, reading, explanation or tags", () => {
  const open = toMarginCorrection(row("open"));
  assert.equal(open.reveal, null);
  const json = JSON.stringify(open);
  for (const leak of ["面白かったです", "おもしろかった", "conjugate themselves", "〜かった", "never"]) assert.ok(!json.includes(leak), leak);
  assert.equal(open.categoryLabel, "活用 · conjugation");
  const revealed = toMarginCorrection(row("revealed"));
  assert.deepEqual(revealed.reveal, {
    fix: "面白かったです",
    fixReading: "おもしろかったです",
    explanation: "い-adjectives conjugate themselves.",
    tags: [{ text: "〜かった", linked: true }],
    queueable: false,
  });
  assert.ok(!JSON.stringify(revealed).includes("never"));
});

test("categoryLabelJa: known categories in Japanese, others in English", () => {
  assert.equal(categoryLabelJa("gap"), "言えなかったこと · gap");
  assert.equal(categoryLabelJa("word-choice"), "言葉選び · word choice");
  assert.equal(categoryLabelJa("politeness-level"), "politeness level");
});

test("toMarginPraise and orderMarginNotes: reading order, orphans last", () => {
  const a = anchorWithContext(TEXT, "家で", 0)!;
  const praise = toMarginPraise(TEXT, { id: "p1", quote: "家で", prefix: a.prefix, suffix: a.suffix, start: a.start, end: a.end, body: "Good で.", tags: [] });
  const orphan = toMarginPraise(TEXT, { id: "p2", quote: "猫", prefix: "", suffix: "", start: null, end: null, body: "", tags: [] });
  assert.equal(orphan.start, null);
  const c = toMarginCorrection({ ...row("open"), start: a.start, end: a.end + 1 });
  const early = toMarginCorrection({ ...row("open"), id: "c0", start: 0, end: 2 });
  const order = orderMarginNotes([orphan, praise, c, early] as MarginNote[]).map((n) => n.id);
  assert.deepEqual(order, ["c0", "c1", "p1", "p2"]);
});

test("markSegments: the strongest mark wins on overlap", () => {
  const segs = markSegments("あいうえお", [
    { id: "p", start: 0, end: 4, mark: "praise" },
    { id: "e", start: 2, end: 3, mark: "error" },
    { id: "u", start: 3, end: 5, mark: "unnatural" },
  ]);
  assert.deepEqual(
    segs.map((s) => [s.text, s.mark, s.ids]),
    [
      ["あい", "praise", ["p"]],
      ["う", "error", ["e", "p"]],
      ["え", "unnatural", ["u", "p"]],
      ["お", "unnatural", ["u"]],
    ],
  );
  assert.deepEqual(markSegments("あ", []).map((s) => s.mark), [null]);
});

test("pageCounts: 朱 leaves dismissed out, 直せた counts self-fixed", () => {
  assert.deepEqual(
    pageCounts(
      [
        { outcome: "self-fixed", severity: "error" },
        { outcome: "revealed", severity: "unnatural" },
        { outcome: "dismissed", severity: "error" },
      ],
      2,
    ),
    { shu: 2, hanamaru: 2, fixed: 1 },
  );
});

// ---- evidence ---------------------------------------------------------------------------------------------------

const tag = (text: string, itemId: string | null): QuestionTag => ({ kind: "vocab", text, itemId });
const TAKEN = new Date("2026-12-31T03:00:00.000Z");

test("buildJournalEvidence: praise notes are the used-well source when present, the jsonb otherwise, never both", () => {
  const entry = { id: "e1", takenAt: TAKEN, usedWell: [{ quote: "家で", note: "", tags: [tag("家", "item-ie")] }] };
  const fromNotes = buildJournalEvidence(entry, [], [
    { kind: "praise", tags: [tag("家", "item-ie")] },
    { kind: "praise", tags: [tag("本", "item-hon"), tag("雨", null)] },
    { kind: "note", tags: [tag("猫", "item-neko")] },
  ]);
  assert.deepEqual(fromNotes.map((r) => [r.itemId, r.correct, r.meta.usedWell]), [["item-ie", true, true], ["item-hon", true, true]]);
  const legacy = buildJournalEvidence(entry, [], [{ kind: "note", tags: [tag("猫", "item-neko")] }]);
  assert.deepEqual(legacy.map((r) => r.itemId), ["item-ie"]);
  assert.deepEqual(buildJournalEvidence(entry, []).map((r) => r.itemId), ["item-ie"]);
});

// ---- schema fixtures ----------------------------------------------------------------------------------------------

type Schema = { type?: string; enum?: readonly string[]; required?: readonly string[]; properties?: Record<string, Schema>; items?: Schema; additionalProperties?: boolean };

/** Enough JSON Schema to check a fixture against the structured-output schemas. Returns the problems. */
function validate(schema: Schema, value: unknown, path = "$"): string[] {
  const t = schema.type;
  if (t === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return [`${path} not an object`];
    const obj = value as Record<string, unknown>;
    const errs = (schema.required ?? []).filter((k) => !(k in obj)).map((k) => `${path}.${k} missing`);
    for (const [k, v] of Object.entries(obj)) {
      const sub = schema.properties?.[k];
      if (!sub) {
        if (schema.additionalProperties === false) errs.push(`${path}.${k} not allowed`);
        continue;
      }
      errs.push(...validate(sub, v, `${path}.${k}`));
    }
    return errs;
  }
  if (t === "array") return Array.isArray(value) ? value.flatMap((v, i) => validate(schema.items ?? {}, v, `${path}[${i}]`)) : [`${path} not a list`];
  if (t === "string") {
    if (typeof value !== "string") return [`${path} not a string`];
    return schema.enum && !schema.enum.includes(value) ? [`${path} not in enum`] : [];
  }
  if (t === "integer") return Number.isInteger(value) ? [] : [`${path} not an integer`];
  return [];
}

const REVIEW_V2_FIXTURE = {
  corrections: [
    {
      quote: "面白いでした",
      occurrence: 0,
      fix: "面白かったです",
      fixReading: "おもしろかったです",
      severity: "error",
      category: "conjugation",
      hint: "い-adjectives have their own past form.",
      explanation: "The adjective carries the past: 面白かった + です.",
      tags: [{ kind: "grammar", text: "〜かった" }],
    },
  ],
  naturalText: "昨日は雨が降ったので、家で本を読みました。本は面白かったです。",
  naturalReading: "きのうはあめがふったので、いえでほんをよみました。ほんはおもしろかったです。",
  gloss: "It rained yesterday, so I read a book at home. The book was interesting.",
  naturalNotes: "",
  usedWell: [{ quote: "家で本を読みました", occurrence: 0, note: "で for the place of an action.", tags: [{ kind: "grammar", text: "で" }] }],
  overall: "A clear little entry. Past forms of い-adjectives are the thing to watch.",
};

test("review v2 fixture matches REVIEW_SCHEMA and parses; a v1-shaped result does not", () => {
  assert.deepEqual(validate(REVIEW_SCHEMA as unknown as Schema, REVIEW_V2_FIXTURE), []);
  const r = parseReviewResult(REVIEW_V2_FIXTURE);
  assert.equal(r.overall, REVIEW_V2_FIXTURE.overall);
  const { praise, dropped } = preparePraise(TEXT, r.usedWell);
  assert.equal(dropped, 0);
  assert.equal(TEXT.slice(praise[0].start, praise[0].end), "家で本を読みました");
  const { overall: _o, ...v1 } = REVIEW_V2_FIXTURE;
  void _o;
  const v1UsedWell = { ...v1, usedWell: [{ quote: "家で", note: "", tags: [] }] };
  assert.deepEqual(validate(REVIEW_SCHEMA as unknown as Schema, v1UsedWell), ["$.overall missing", "$.usedWell[0].occurrence missing"]);
  assert.throws(() => parseReviewResult(v1UsedWell));
});

test("recheck fixture matches RECHECK_SCHEMA; only the asked subset is kept", () => {
  const fixture = {
    verdicts: [
      { position: 2, verdict: "fixed" },
      { position: 5, verdict: "not-fixed" },
    ],
    newErrors: [{ quote: "読みまた", note: "Missing し: 読みました." }],
  };
  assert.deepEqual(validate(RECHECK_SCHEMA as unknown as Schema, fixture), []);
  const r = parseRecheckResult(fixture, [2]);
  assert.deepEqual(r.verdicts, [{ position: 2, verdict: "fixed" }]);
  assert.equal(r.newErrors.length, 1);
  assert.deepEqual(validate(RECHECK_SCHEMA as unknown as Schema, { verdicts: [{ position: 1, verdict: "maybe" }], newErrors: [] }), ["$.verdicts[0].verdict not in enum"]);
});

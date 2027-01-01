import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anchorAt,
  anchorWithContext,
  cleanNoteText,
  cleanSelection,
  CONTEXT_CHARS,
  isWordSelection,
  markSegments,
  MAX_SELECTION_CHARS,
  orderMarginNotes,
  questionUserMessage,
  selectionSentence,
  toMarginPraise,
  toMarginSelfNote,
  type MarginNote,
  type QuestionContext,
} from "./journal-core.ts";

// Invented text only (public repo).
const TEXT = "きのう、ねこと公園へ行きました。\nとても楽しかったです！　また行きたい。";

test("cleanSelection: orders, clamps and trims whitespace at both ends", () => {
  const at = TEXT.indexOf("公園");
  assert.deepEqual(cleanSelection(TEXT, at + 2, at), { start: at, end: at + 2, quote: "公園" });
  // Line break and ideographic space at the ends are dropped.
  const nl = TEXT.indexOf("\n");
  const s = cleanSelection(TEXT, nl - 1, nl + 3)!;
  assert.equal(s.quote, "。\nとて");
  const sp = TEXT.indexOf("　");
  assert.deepEqual(cleanSelection(TEXT, sp - 1, sp + 1)?.quote, "！");
  assert.equal(cleanSelection(TEXT, -5, 2)?.start, 0);
  assert.equal(cleanSelection(TEXT, TEXT.length - 2, TEXT.length + 10)?.end, TEXT.length);
});

test("cleanSelection: empty, whitespace-only and too long are rejected", () => {
  assert.equal(cleanSelection(TEXT, 3, 3), null);
  const sp = TEXT.indexOf("　");
  assert.equal(cleanSelection(TEXT, sp, sp + 1), null);
  assert.equal(cleanSelection(TEXT, Number.NaN, 2), null);
  const long = "あ".repeat(MAX_SELECTION_CHARS + 1);
  assert.equal(cleanSelection(long, 0, long.length), null);
  assert.equal(cleanSelection(long, 0, MAX_SELECTION_CHARS)?.quote.length, MAX_SELECTION_CHARS);
});

test("cleanSelection never splits a surrogate pair", () => {
  const t = "a𠮷b";
  assert.equal(cleanSelection(t, 2, 4)?.quote, "𠮷b");
  assert.equal(cleanSelection(t, 0, 2)?.quote, "a𠮷");
});

test("isWordSelection: short, no spaces, no sentence punctuation", () => {
  assert.equal(isWordSelection("公園"), true);
  assert.equal(isWordSelection("楽しかった"), true);
  assert.equal(isWordSelection("行きました。"), false);
  assert.equal(isWordSelection("ねこと、"), false);
  assert.equal(isWordSelection("また 行き"), false);
  assert.equal(isWordSelection("「ねこ」"), false);
  assert.equal(isWordSelection(""), false);
  assert.equal(isWordSelection("あ".repeat(12)), true);
  assert.equal(isWordSelection("あ".repeat(13)), false);
  // Counted in characters, not UTF-16 units.
  assert.equal(isWordSelection("𠮷".repeat(12)), true);
});

test("selectionSentence: the sentence holding it, or every sentence it touches", () => {
  const at = TEXT.indexOf("公園");
  assert.equal(selectionSentence(TEXT, at, at + 2).text, "きのう、ねこと公園へ行きました。");
  const a = TEXT.indexOf("した");
  const b = TEXT.indexOf("とても") + 2;
  const s = selectionSentence(TEXT, a, b);
  assert.equal(s.text, "きのう、ねこと公園へ行きました。\nとても楽しかったです！");
  assert.equal(TEXT.slice(s.start, s.end), s.text);
});

test("anchorAt: offsets plus context, matching anchorWithContext", () => {
  const at = TEXT.indexOf("楽しかった");
  assert.deepEqual(anchorAt(TEXT, at, at + 5), anchorWithContext(TEXT, "楽しかった", 0));
  const a = anchorAt(TEXT, 0, 3)!;
  assert.equal(a.prefix, "");
  assert.equal(a.suffix.length, CONTEXT_CHARS);
  assert.equal(anchorAt(TEXT, 3, 3), null);
  assert.equal(anchorAt(TEXT, -1, 2), null);
  assert.equal(anchorAt(TEXT, 0, TEXT.length + 1), null);
  // An overlapping repeat no occurrence number reaches.
  const r = anchorAt("あああ", 1, 3)!;
  assert.deepEqual([r.start, r.end, r.prefix, r.suffix], [1, 3, "あ", ""]);
});

test("toMarginSelfNote: anchored, orphaned and resolved", () => {
  const at = TEXT.indexOf("公園");
  const a = anchorAt(TEXT, at, at + 2)!;
  const n = toMarginSelfNote(TEXT, { id: "n1", kind: "note", quote: "公園", ...a, body: "park", answer: null, resolvedAt: null });
  assert.deepEqual([n.start, n.end, n.resolved], [at, at + 2, false]);
  const q = toMarginSelfNote(TEXT, { id: "q1", kind: "question", quote: "犬", prefix: "", suffix: "", start: 0, end: 1, body: "?", answer: "ok", resolvedAt: new Date() });
  assert.deepEqual([q.start, q.end, q.resolved, q.answer], [null, null, true, "ok"]);
});

test("orderMarginNotes: his notes come after corrections and praise on the same start", () => {
  const at = TEXT.indexOf("公園");
  const a = anchorAt(TEXT, at, at + 2)!;
  const self = toMarginSelfNote(TEXT, { id: "s", kind: "question", quote: "公園", ...a, body: "", answer: null, resolvedAt: null });
  const praise = toMarginPraise(TEXT, { id: "p", quote: "公園", ...a, body: "", tags: [] });
  const early = toMarginSelfNote(TEXT, { id: "e", kind: "note", quote: "きのう", ...anchorAt(TEXT, 0, 3)!, body: "", answer: null, resolvedAt: null });
  assert.deepEqual(orderMarginNotes([self, praise, early] as MarginNote[]).map((n) => n.id), ["e", "p", "s"]);
});

test("markSegments: a note is the weakest mark but still flags the segment as noted", () => {
  const segs = markSegments("あいうえ", [
    { id: "n", start: 0, end: 3, mark: "note" },
    { id: "e", start: 1, end: 2, mark: "error" },
  ]);
  assert.deepEqual(
    segs.map((s) => [s.text, s.mark, s.noted]),
    [
      ["あ", "note", true],
      ["い", "error", true],
      ["う", "note", true],
      ["え", null, false],
    ],
  );
});

test("cleanNoteText: strings only, CRLF normalised, trimmed", () => {
  assert.equal(cleanNoteText("  a\r\nb  "), "a\nb");
  assert.equal(cleanNoteText(42), "");
  assert.equal(cleanNoteText(undefined), "");
});

const CTX: QuestionContext = {
  entryDate: "2026-12-30",
  status: "hints",
  text: TEXT,
  intent: "I went to the park with my cat.",
  natural: "昨日、猫と公園に行きました。",
  corrections: [
    { quote: "公園へ", category: "particle", hint: "Think about the particle.", outcome: "open", fix: "公園に", explanation: "SECRET" },
    { quote: "きのう", category: "kanji", hint: "", outcome: "self-fixed", fix: "昨日", explanation: "Usually written in kanji." },
    { quote: "また", category: "other", hint: "", outcome: "dismissed", fix: "x", explanation: "" },
  ],
  notes: [
    { kind: "note", quote: "ねこ", body: "my cat" },
    { kind: "note", quote: "公園", body: "   " },
  ],
  selection: { quote: "公園へ", sentence: "きのう、ねこと公園へ行きました。" },
  question: "  この部分について、へとにの違いは？ ",
};

test("questionUserMessage: an open correction is its hint only; no natural version in hints", () => {
  const m = questionUserMessage(CTX);
  assert.match(m, /<entry date="2026-12-30" status="hints">/);
  assert.match(m, /「公園へ」 \(particle\), not yet revealed to him\. Hint: Think about the particle\./);
  assert.doesNotMatch(m, /公園に|SECRET/);
  assert.match(m, /「きのう」 → 「昨日」 \(kanji, self-fixed\)/);
  assert.match(m, /set aside by him as not a mistake/);
  assert.doesNotMatch(m, /<natural-version>/);
  assert.match(m, /- note on 「ねこ」: my cat/);
  assert.doesNotMatch(m, /「公園」:/);
  assert.ok(m.trimEnd().endsWith("<question>\nこの部分について、へとにの違いは？\n</question>"));
});

test("questionUserMessage: the natural version once revealed; sections left out when empty", () => {
  const m = questionUserMessage({ ...CTX, status: "revealed", intent: null, corrections: [], notes: [] });
  assert.match(m, /<natural-version>\n昨日、猫と公園に行きました。\n<\/natural-version>/);
  assert.doesNotMatch(m, /<intent>|<corrections>|<margin-notes>/);
});

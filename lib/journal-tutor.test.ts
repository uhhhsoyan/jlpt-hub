import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anchorAt,
  orderMarginNotes,
  toMarginTutorNote,
  tutorAboutLine,
  type MarginCorrection,
  type MarginNote,
  type MarginPraise,
} from "./journal-core.ts";

// Invented text only (public repo).
const TEXT = "きのう、ねこと公園へ行きました。とても高いでした。";
const at = TEXT.indexOf("高いでした");

const correction = (over: Partial<MarginCorrection> = {}): MarginCorrection => ({
  kind: "correction",
  id: "c1",
  position: 0,
  quote: "高いでした",
  start: at,
  end: at + 5,
  severity: "error",
  category: "conjugation",
  categoryLabel: "活用",
  hint: "い-adjectives carry the past themselves.",
  outcome: "open",
  attempt: null,
  confidence: null,
  reveal: null,
  ...over,
});

const reveal = { fix: "高かったです", fixReading: "たかかったです", explanation: "", tags: [], queueable: false };

test("tutorAboutLine: an open correction gives the hint and says the fix is not revealed", () => {
  const line = tutorAboutLine(correction());
  assert.match(line, /correction on 「高いでした」 \(chars \d+–\d+\), category conjugation \(活用\), error/);
  assert.match(line, /not revealed yet; the hint they see: い-adjectives carry the past themselves\./);
  assert.ok(!line.includes("高かった"), "no fix leaks from an open correction");
  // A try that differs from the quote is named; the untouched quote is not.
  assert.match(tutorAboutLine(correction({ attempt: "高かったでした" })), /Their current try: 「高かったでした」/);
  assert.ok(!tutorAboutLine(correction({ attempt: "高いでした" })).includes("current try"));
});

test("tutorAboutLine: a revealed or self-fixed correction names the fix and the try", () => {
  const revealed = tutorAboutLine(correction({ outcome: "revealed", attempt: "高いかったです", reveal }));
  assert.match(revealed, /Revealed: the fix is 「高かったです」\. Their try was 「高いかったです」\.$/);
  const fixed = tutorAboutLine(correction({ outcome: "self-fixed", attempt: "高かったです", reveal }));
  assert.match(fixed, /Their try was 「高かったです」, which fixed it\.$/);
  const deletion = tutorAboutLine(correction({ outcome: "revealed", reveal: { ...reveal, fix: "" } }));
  assert.match(deletion, /the fix is \(delete it\)\.$/);
  assert.match(tutorAboutLine(correction({ outcome: "dismissed", reveal })), /set it aside as not a mistake\.$/);
});

test("tutorAboutLine: praise names the 花丸 and why", () => {
  const p: MarginPraise = { kind: "praise", id: "p1", quote: "公園へ行きました", start: 7, end: 15, body: "Natural use of へ.", tags: [] };
  assert.equal(tutorAboutLine(p), "The learner opened the tutor from the 花丸 (praise) on 「公園へ行きました」: Natural use of へ.");
  assert.equal(tutorAboutLine({ ...p, body: "" }), "The learner opened the tutor from the 花丸 (praise) on 「公園へ行きました」.");
});

test("toMarginTutorNote: anchored by its offsets, unanchored without a quote, orphaned when the words are gone", () => {
  const a = anchorAt(TEXT, at, at + 5)!;
  const row = { id: "t1", quote: "高いでした", ...a, body: "い形容詞の過去…", threadId: "th1", resolvedAt: null };
  assert.deepEqual(toMarginTutorNote(TEXT, row), { kind: "tutor", id: "t1", quote: "高いでした", start: at, end: at + 5, body: "い形容詞の過去…", threadId: "th1", resolved: false });
  const loose = toMarginTutorNote(TEXT, { ...row, quote: "", prefix: "", suffix: "", start: null, end: null });
  assert.equal(loose.start, null);
  assert.equal(loose.end, null);
  const orphan = toMarginTutorNote("ぜんぜん違う文。", row);
  assert.equal(orphan.start, null);
  assert.equal(toMarginTutorNote(TEXT, { ...row, resolvedAt: new Date() }).resolved, true);
});

test("orderMarginNotes: a tutor note sorts after the others on a tie; unanchored ones go last", () => {
  const notes: MarginNote[] = [
    { kind: "tutor", id: "loose", quote: "", start: null, end: null, body: "x", threadId: null, resolved: false },
    { kind: "tutor", id: "t", quote: "高いでした", start: at, end: at + 5, body: "x", threadId: null, resolved: false },
    correction(),
    { kind: "note", id: "n", quote: "高いでした", start: at, end: at + 5, body: "", answer: null, resolved: false },
    { kind: "praise", id: "p", quote: "公園", start: 7, end: 9, body: "", tags: [] },
  ];
  assert.deepEqual(
    orderMarginNotes(notes).map((n) => n.id),
    ["p", "c1", "n", "t", "loose"],
  );
});

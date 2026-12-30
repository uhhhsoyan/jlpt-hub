import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanCardFields,
  correctedSentence,
  outputCardsExportFilename,
  parseCardifyResult,
  sentenceRanges,
  toOutputCardTsv,
  type CardCorrection,
} from "./output-cards-core.ts";

// Invented sentences only (the repo is public).

/** A correction on `quote`'s first appearance in `text` (or its `nth`). */
function corr(text: string, id: string, quote: string, fix: string, outcome = "revealed", nth = 0): CardCorrection {
  let start = -1;
  for (let k = 0; k <= nth; k++) start = text.indexOf(quote, start + 1);
  assert.ok(start >= 0, `quote ${quote} not in text`);
  return { id, start, end: start + quote.length, fix, outcome };
}

const slices = (text: string) => sentenceRanges(text).map((r) => text.slice(r.start, r.end));

test("sentenceRanges splits on 。！？ and newlines, keeping the terminator", () => {
  assert.deepEqual(slices("朝ごはんを食べた。学校に行った！楽しかった？"), ["朝ごはんを食べた。", "学校に行った！", "楽しかった？"]);
  assert.deepEqual(slices("一行目\n二行目。三行目"), ["一行目", "二行目。", "三行目"]);
  assert.deepEqual(slices("本当？！すごい。"), ["本当？！", "すごい。"]);
  assert.deepEqual(slices("\n\n"), []);
  assert.deepEqual(slices(""), []);
});

test("correctedSentence: one correction gives its sentence with the fix", () => {
  const text = "今日は雨でした。私は図書館を行きました。本を読みました。";
  const c = corr(text, "a", "を行き", "に行き");
  assert.deepEqual(correctedSentence(text, [c], "a"), { japanese: "私は図書館に行きました。", wholeText: false });
});

test("correctedSentence applies every non-dismissed correction in the same sentence", () => {
  const text = "昨日は友達と公園を行って、サッカーをしたでした。夜は早く寝た。";
  const a = corr(text, "a", "を行って", "に行って");
  const b = corr(text, "b", "したでした", "しました");
  const dismissed = corr(text, "c", "友達と", "友達で", "dismissed");
  const elsewhere = corr(text, "d", "早く", "はやく");
  const out = correctedSentence(text, [a, b, dismissed, elsewhere], "b");
  assert.deepEqual(out, { japanese: "昨日は友達と公園に行って、サッカーをしました。", wholeText: false });
});

test("correctedSentence handles a deletion fix", () => {
  const text = "駅まで歩いた。とてもとても疲れた。";
  const c = corr(text, "a", "とても", "", "self-fixed");
  assert.equal(correctedSentence(text, [c], "a")?.japanese, "とても疲れた。");
});

test("correctedSentence falls back to the whole text when a correction crosses a sentence boundary", () => {
  const text = "雨が降った。でも散歩した。夜は寒かった。";
  const crossing = corr(text, "a", "降った。でも", "降ったけど");
  const other = corr(text, "b", "寒かった", "寒かったです");
  const out = correctedSentence(text, [crossing, other], "a");
  assert.deepEqual(out, { japanese: "雨が降ったけど散歩した。夜は寒かったです。", wholeText: true });
});

test("correctedSentence trims the sentence and works across lines", () => {
  const text = "  月曜日です。\n  電車が遅れるでした。";
  const c = corr(text, "a", "遅れるでした", "遅れました");
  assert.deepEqual(correctedSentence(text, [c], "a"), { japanese: "電車が遅れました。", wholeText: false });
});

test("correctedSentence: a gap correction replaces the bracketed English", () => {
  const text = "[umbrella]を忘れた。";
  const c = corr(text, "a", "[umbrella]", "傘");
  assert.equal(correctedSentence(text, [c], "a")?.japanese, "傘を忘れた。");
});

test("correctedSentence prefers the target when corrections overlap", () => {
  const text = "毎日日本語を勉強するです。";
  const target = corr(text, "a", "勉強するです", "勉強します");
  const overlap = corr(text, "b", "するです", "しています");
  assert.equal(correctedSentence(text, [overlap, target], "a")?.japanese, "毎日日本語を勉強します。");
});

test("correctedSentence returns null for a missing, dismissed or out-of-range target", () => {
  const text = "猫がいる。";
  const dismissed = corr(text, "a", "が", "は", "dismissed");
  assert.equal(correctedSentence(text, [dismissed], "a"), null);
  assert.equal(correctedSentence(text, [dismissed], "zzz"), null);
  assert.equal(correctedSentence(text, [{ id: "x", start: 3, end: 40, fix: "", outcome: "revealed" }], "x"), null);
});

test("cleanCardFields trims, nulls a blank hint and requires the rest", () => {
  assert.deepEqual(cleanCardFields({ japanese: " 猫がいる。 ", reading: "ねこがいる。", promptEn: " There is a cat. ", hint: "  " }), {
    japanese: "猫がいる。",
    reading: "ねこがいる。",
    promptEn: "There is a cat.",
    hint: null,
  });
  assert.equal(typeof cleanCardFields({ japanese: "", reading: "x", promptEn: "x" }), "string");
  assert.equal(typeof cleanCardFields({ japanese: "x", reading: "", promptEn: "x" }), "string");
  assert.equal(typeof cleanCardFields({ japanese: "x", reading: "x", promptEn: "" }), "string");
  assert.equal(typeof cleanCardFields({ japanese: "x", reading: "x", promptEn: "x", hint: "h".repeat(301) }), "string");
  assert.equal(typeof cleanCardFields({ japanese: 3, reading: "x", promptEn: "x" }), "string");
});

test("parseCardifyResult checks the three strings", () => {
  assert.deepEqual(parseCardifyResult({ reading: " ねこ ", promptEn: " Cat ", hint: " noun " }), { reading: "ねこ", promptEn: "Cat", hint: "noun" });
  assert.deepEqual(parseCardifyResult({ reading: "ねこ", promptEn: "Cat", hint: "" }).hint, "");
  assert.throws(() => parseCardifyResult(null));
  assert.throws(() => parseCardifyResult([]));
  assert.throws(() => parseCardifyResult({ reading: "ねこ", promptEn: "Cat" }));
  assert.throws(() => parseCardifyResult({ reading: "", promptEn: "Cat", hint: "" }));
});

test("toOutputCardTsv: header, prompt and hint on the front, Japanese and reading on the back", () => {
  const tsv = toOutputCardTsv([
    { origin: "journal", promptEn: "I went to the library.", hint: "に for a destination", japanese: "図書館に行きました。", reading: "としょかんにいきました。" },
  ]);
  const lines = tsv.split("\n");
  assert.deepEqual(lines.slice(0, 4), ["#separator:tab", "#html:true", "#columns:Front\tBack\tTags", "#tags column:3"]);
  assert.equal(lines[4], "I went to the library.<br>に for a destination\t図書館に行きました。<br>としょかんにいきました。\tjlpt-hub output journal");
  assert.equal(lines[5], "");
  assert.equal(lines.length, 6);
});

test("toOutputCardTsv: an empty or missing hint leaves the front as the prompt alone", () => {
  const rows = toOutputCardTsv([
    { origin: "journal", promptEn: "It rained.", hint: null, japanese: "雨が降った。", reading: "あめがふった。" },
    { origin: "journal", promptEn: "It snowed.", hint: "  ", japanese: "雪が降った。", reading: "ゆきがふった。" },
  ]).split("\n");
  assert.equal(rows[4].split("\t")[0], "It rained.");
  assert.equal(rows[5].split("\t")[0], "It snowed.");
});

test("toOutputCardTsv flattens tabs and newlines and escapes HTML and quotes", () => {
  const [, , , , row] = toOutputCardTsv([
    { origin: "journal", promptEn: '"Say"\tthis\nplease <now> & then', hint: "a\r\nb", japanese: "一行目\n二行目", reading: "いち\tに" },
  ]).split("\n");
  const cols = row.split("\t");
  assert.equal(cols.length, 3);
  assert.equal(cols[0], "&quot;Say&quot; this please &lt;now&gt; &amp; then<br>a b");
  assert.equal(cols[1], "一行目 二行目<br>いち に");
});

test("outputCardsExportFilename follows the queue's pattern", () => {
  assert.equal(outputCardsExportFilename("queued", new Date("2026-12-20T05:00:00Z")), "jlpt-hub-output-cards-queued-2026-12-20.tsv");
});

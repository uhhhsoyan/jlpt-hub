import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSystemPrompt,
  encodeEvent,
  entryContextText,
  HARD_TO_UNDO,
  HUB_ADDENDUM,
  hubNoteText,
  NdjsonDecoder,
  parseApproveBody,
  parseChatBody,
  parseHubNote,
  parseUserText,
  pendingToolUses,
  titleFromMessage,
  toApiMessages,
  toolResultBlock,
  userMessageText,
  type ChatRequestBody,
  type EntryContext,
  type StoredMessage,
} from "./chat-core.ts";
import type { ChatStreamEvent } from "./types.ts";

const UUID = "6f1c1b7e-8a35-4c51-9d55-0d0f2a1b2c3d";

test("ndjson: one event per line, round-trips across arbitrary chunk splits", () => {
  const events: ChatStreamEvent[] = [
    { t: "text", delta: "line one\nline two 「日本語」" },
    { t: "tool_start", id: "tu_1", name: "get_readiness", input: {} },
    { t: "tool_result", id: "tu_1", summary: "Looked up readiness", isError: false, undo: false },
    { t: "done", threadId: UUID, messageIds: ["a", "b"] },
  ];
  const wire = events.map(encodeEvent).join("");
  assert.equal(wire.split("\n").length, events.length + 1);
  for (const size of [1, 3, 7, 1000]) {
    const d = new NdjsonDecoder();
    const out: ChatStreamEvent[] = [];
    for (let i = 0; i < wire.length; i += size) out.push(...d.push(wire.slice(i, i + size)));
    out.push(...d.flush());
    assert.deepEqual(out, events, `chunk size ${size}`);
  }
});

test("ndjson: a final line without newline is flushed; junk becomes an error event", () => {
  const d = new NdjsonDecoder();
  assert.deepEqual(d.push('{"t":"text","delta":"a"}\n\nnot json\n{"t":"done"}'), [
    { t: "text", delta: "a" },
    { t: "error", message: "The stream sent a line that is not JSON." },
  ]);
  assert.deepEqual(d.flush(), [{ t: "done" }]);
  assert.deepEqual(d.flush(), []);
});

test("title: first 40 characters, whitespace collapsed, ellipsis when cut", () => {
  assert.equal(titleFromMessage("  今日は\n\n何を  勉強した？ "), "今日は 何を 勉強した？");
  const long = "あ".repeat(50);
  assert.equal(titleFromMessage(long), `${"あ".repeat(40)}…`);
  assert.equal(titleFromMessage("   "), "New thread");
});

test("selection: quoted on its own first line and parsed back", () => {
  const sel = { quote: "としょかんで", start: 5, end: 11 };
  const text = userMessageText("  なぜ違う？ ", sel);
  assert.equal(text, "「としょかんで」 (chars 5–11)\n\nなぜ違う？");
  assert.deepEqual(parseUserText(text), { selection: sel, about: null, message: "なぜ違う？" });
  assert.deepEqual(parseUserText("plain\n\nmessage"), { selection: null, about: null, message: "plain\n\nmessage" });
  assert.equal(userMessageText("hi", null), "hi");
});

test("system prompt: instructions cached first, addendum second, context only when given", () => {
  const blocks = buildSystemPrompt("STUB INSTRUCTIONS", null);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0], { type: "text", text: "STUB INSTRUCTIONS", cache_control: { type: "ephemeral" } });
  assert.equal(blocks[1].text, HUB_ADDENDUM);
  assert.equal(blocks[1].cache_control, undefined);
  const withCtx = buildSystemPrompt("STUB", "CTX");
  assert.equal(withCtx.length, 3);
  assert.equal(withCtx[2].text, "CTX");
  for (const name of HARD_TO_UNDO) assert.ok(HUB_ADDENDUM.includes(name), `addendum names ${name}`);
});

test("entry context: text, corrections with outcomes, notes and natural version", () => {
  const e: EntryContext = {
    id: UUID,
    date: "2026-12-30",
    status: "reviewed",
    medium: "typed",
    intent: "I went to the library",
    text: "きのう としょかんに いきました。",
    revisedText: null,
    overall: "よく書けました。",
    naturalText: "きのう、図書館に行きました。",
    naturalReading: "きのう、としょかんにいきました。",
    gloss: "Yesterday I went to the library.",
    corrections: [
      { quote: "いきました", start: 10, end: 15, fix: "行きました", severity: "unnatural", category: "kanji", explanation: "Write it in kanji.", outcome: "revealed", attempt: "いきました" },
      { quote: "。", start: 15, end: 16, fix: "", severity: "error", category: "extra-word", explanation: "x", outcome: "open", attempt: null },
    ],
    notes: [
      { kind: "praise", author: "ai", quote: "としょかん", body: "Good word.", resolved: false },
      { kind: "note", author: "self", quote: "", body: "", resolved: false },
    ],
  };
  const text = entryContextText(e);
  assert.match(text, /- date: 2026-12-30/);
  assert.match(text, /- status: reviewed \(typed\)/);
  assert.match(text, /what they meant \(English\): I went to the library/);
  assert.match(text, /「いきました」 \(chars 10–15\) → 「行きました」 \[unnatural, kanji, outcome revealed; their try: 「いきました」\]: Write it in kanji\./);
  assert.match(text, /→ 「\(delete\)」/);
  assert.match(text, /praise by ai: 「としょかん」 Good word\./);
  assert.doesNotMatch(text, /note by self/);
  assert.match(text, /### Natural version\n\nきのう、図書館に行きました。\nReading: /);
  assert.match(text, /### Teacher's overall comment/);
});

const tu = (id: string, name = "get_readiness") => ({ type: "tool_use" as const, id, name, input: {} });

test("history: consecutive same-role rows merge; tool results lead a user message", () => {
  const rows: StoredMessage[] = [
    { id: "1", role: "user", content: [{ type: "text", text: "hi" }] },
    { id: "2", role: "assistant", content: [{ type: "text", text: "checking" }, tu("a"), tu("b", "delete_insight")] },
    { id: "3", role: "user", content: [toolResultBlock("a", "{}", false)] },
    { id: "4", role: "user", content: [{ type: "text", text: "never mind" }] },
    { id: "5", role: "user", content: [toolResultBlock("b", "skipped", false)] },
  ];
  const msgs = toApiMessages(rows);
  assert.equal(msgs.length, 3);
  assert.deepEqual(
    (msgs[2].content as { type: string }[]).map((b) => b.type),
    ["tool_result", "tool_result", "text"],
  );
  assert.equal(rows[2].content.length, 1, "rows are not mutated");
});

test("pending: tool_use blocks of the last assistant row without a later result", () => {
  const base: StoredMessage[] = [
    { id: "1", role: "user", content: [{ type: "text", text: "hi" }] },
    { id: "2", role: "assistant", content: [tu("a"), tu("b", "delete_insight"), tu("c", "update_session")] },
    { id: "3", role: "user", content: [toolResultBlock("a", "{}", false)] },
  ];
  assert.deepEqual(pendingToolUses(base).map((u) => u.id), ["b", "c"]);
  assert.deepEqual(pendingToolUses([...base, { id: "4", role: "user", content: [toolResultBlock("b", "x", false), toolResultBlock("c", "x", false)] }]), []);
  assert.deepEqual(pendingToolUses([base[0]]), []);
});

test("tool result block: error flag only when set; empty text gets a placeholder", () => {
  assert.deepEqual(toolResultBlock("x", "ok", false), { type: "tool_result", tool_use_id: "x", content: "ok" });
  assert.deepEqual(toolResultBlock("x", "", true), { type: "tool_result", tool_use_id: "x", content: "(no output)", is_error: true });
});

test("hub note: marker round-trips", () => {
  const t = hubNoteText("undid", "toolu_01", "Queued 食べる");
  assert.deepEqual(parseHubNote(t), { kind: "undid", toolUseId: "toolu_01" });
  assert.equal(parseHubNote("[Hub] nothing"), null);
});

test("chat body: validation", () => {
  assert.equal(typeof parseChatBody(null), "string");
  assert.equal(typeof parseChatBody({ message: "  " }), "string");
  assert.equal(typeof parseChatBody({ message: "x", threadId: "nope" }), "string");
  assert.equal(typeof parseChatBody({ message: "x", context: { kind: "other", id: UUID } }), "string");
  assert.equal(typeof parseChatBody({ message: "x", selection: { quote: "a", start: 3, end: 1 } }), "string");
  assert.equal(typeof parseChatBody({ message: "x".repeat(9000) }), "string");
  assert.deepEqual(parseChatBody({ message: "x", context: { kind: "journal_entry", id: UUID }, selection: { quote: "a", start: 1, end: 2 } }), {
    threadId: null,
    message: "x",
    context: { kind: "journal_entry", id: UUID },
    selection: { quote: "a", start: 1, end: 2 },
    about: null,
  });
  assert.equal((parseChatBody({ message: "x", about: "  About the\n correction  " }) as ChatRequestBody).about, "About the correction");
  assert.equal((parseChatBody({ message: "x", about: "   " }) as ChatRequestBody).about, null);
  assert.equal(typeof parseChatBody({ message: "x", about: 3 }), "string");
  assert.equal(typeof parseChatBody({ message: "x", about: "a".repeat(5000) }), "string");
});

test("about line: stored between the selection and the message, hidden again when parsed", () => {
  const sel = { quote: "高いでした", start: 10, end: 15 };
  const text = userMessageText("なぜ？", sel, "About the correction on 「高いでした」:\nい-adjective past");
  assert.equal(text, "「高いでした」 (chars 10–15)\n\n[Hub: about] About the correction on 「高いでした」: い-adjective past\n\nなぜ？");
  assert.deepEqual(parseUserText(text), { selection: sel, about: "About the correction on 「高いでした」: い-adjective past", message: "なぜ？" });
  // Without a selection (an orphaned note) the about line leads.
  const bare = userMessageText("hi", null, "About the 花丸");
  assert.deepEqual(parseUserText(bare), { selection: null, about: "About the 花丸", message: "hi" });
  // A message that merely mentions the marker mid-text is left alone.
  assert.deepEqual(parseUserText("see [Hub: about] x"), { selection: null, about: null, message: "see [Hub: about] x" });
  assert.equal(userMessageText("hi", null, "   "), "hi");
  assert.ok(HUB_ADDENDUM.includes("[Hub: about]"));
});

test("approve body: validation", () => {
  assert.deepEqual(parseApproveBody({ threadId: UUID, toolUseId: "toolu_1", approve: false }), { threadId: UUID, toolUseId: "toolu_1", approve: false });
  assert.equal(typeof parseApproveBody({ threadId: UUID, toolUseId: "toolu_1", approve: "yes" }), "string");
  assert.equal(typeof parseApproveBody({ threadId: "x", toolUseId: "toolu_1", approve: true }), "string");
});

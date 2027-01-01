import { test } from "node:test";
import assert from "node:assert/strict";
import { hubNoteText, SKIPPED_BY_LEARNER, SUPERSEDED_BY_MESSAGE, toolResultBlock, type StoredMessage } from "./chat-core.ts";
import { applyStreamEvent, insightDraft, presetsFor, selectionBefore, setToolState, toViewItems } from "./chat-view.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const text = (t: string) => ({ type: "text" as const, text: t });
const use = (id: string, name: string, input: unknown = {}) => ({ type: "tool_use" as const, id, name, input });

test("view: user text with a selection chip, tutor text, receipts with undo", () => {
  const rows: StoredMessage[] = [
    { id: "r1", role: "user", content: [text("「高いでした」 (chars 3–8)\n\nなぜ？")] },
    { id: "r2", role: "assistant", content: [{ type: "thinking", thinking: "", signature: "s" }, text("い形容詞です。"), use("t1", "queue_vocab", { words: [{ text: "高い" }] })] },
    { id: "r3", role: "user", content: [toolResultBlock("t1", JSON.stringify({ queued: 1, bumped: 0, words: [{ id: ID, created: true }] }), false)] },
    { id: "r4", role: "assistant", content: [text("キューに入れました。")] },
  ];
  const items = toViewItems(rows);
  assert.deepEqual(items[0], { kind: "user", id: "r1:0", text: "なぜ？", selection: { quote: "高いでした", start: 3, end: 8 } });
  assert.equal(items[1].kind, "assistant");
  assert.deepEqual(items[2], { kind: "tool", id: "t1", name: "queue_vocab", input: { words: [{ text: "高い" }] }, state: "done", summary: "Queued 高い", undoable: true });
  assert.deepEqual(
    items.filter((i) => i.kind === "assistant").map((i) => i.kind === "assistant" && i.endOfReply),
    [false, true],
  );
});

test("view: a pending hard-to-undo call is an approval; a dropped reversible one is interrupted", () => {
  const rows: StoredMessage[] = [
    { id: "r1", role: "user", content: [text("消して")] },
    { id: "r2", role: "assistant", content: [use("t1", "delete_insight", { insight_id: ID }), use("t2", "get_readiness")] },
  ];
  const [, a, b] = toViewItems(rows);
  assert.equal(a.kind === "tool" && a.state, "approval");
  assert.equal(a.kind === "tool" && a.summary, "Delete an insight permanently");
  assert.equal(b.kind === "tool" && b.state, "interrupted");
});

test("view: skipped, superseded, errors and undone", () => {
  const rows: StoredMessage[] = [
    { id: "r1", role: "user", content: [text("go")] },
    { id: "r2", role: "assistant", content: [use("t1", "delete_insight"), use("t2", "update_session"), use("t3", "log_study"), use("t4", "log_insight")] },
    {
      id: "r3",
      role: "user",
      content: [
        toolResultBlock("t1", SKIPPED_BY_LEARNER, false),
        toolResultBlock("t2", SUPERSEDED_BY_MESSAGE, false),
        toolResultBlock("t3", "Unknown source", true),
        toolResultBlock("t4", JSON.stringify({ id: ID }), false),
      ],
    },
    { id: "r4", role: "user", content: [text(hubNoteText("undid", "t4", "Logged insight"))] },
  ];
  const tools = toViewItems(rows).filter((i) => i.kind === "tool");
  assert.deepEqual(
    tools.map((t) => t.kind === "tool" && t.state),
    ["skipped", "skipped", "error", "undone"],
  );
  assert.equal(tools[2].kind === "tool" && tools[2].summary, "Log study failed: Unknown source");
  assert.equal(toViewItems(rows).some((i) => i.kind === "user" && i.text.includes("[Hub")), false, "hub notes are not learner bubbles");
});

test("presets by scope", () => {
  assert.deepEqual(presetsFor(false, null).slice(0, 2), ["今週の弱点は？", "クイズして"]);
  assert.ok(presetsFor(true, null)[0].includes("日記"));
  assert.ok(presetsFor(true, { quote: "高い", start: 0, end: 2 }).includes("意味は？"));
  assert.ok(presetsFor(true, { quote: "きのう、としょかんに行きました", start: 0, end: 15 }).includes("なぜ違う？"));
});

test("insight draft is trimmed and clipped", () => {
  assert.equal(insightDraft("  abc  "), "abc");
  assert.equal(Array.from(insightDraft("x".repeat(700), 10)).length, 10);
});

test("live: text deltas build one tutor item until a tool card; done marks the end of the reply", () => {
  let items = toViewItems([{ id: "r1", role: "user", content: [text("hi")] }]);
  items = applyStreamEvent(items, { t: "text", delta: "こん" });
  items = applyStreamEvent(items, { t: "text", delta: "にちは" });
  assert.equal(items.length, 2);
  assert.equal(items[1].kind === "assistant" && items[1].text, "こんにちは");
  items = applyStreamEvent(items, { t: "tool_start", id: "t1", name: "log_insight", input: {} });
  assert.equal(items[2].kind === "tool" && items[2].state, "running");
  items = applyStreamEvent(items, { t: "tool_result", id: "t1", summary: "Logged insight", isError: false, undo: true });
  assert.deepEqual(items[2], { kind: "tool", id: "t1", name: "log_insight", input: {}, state: "done", summary: "Logged insight", undoable: true });
  items = applyStreamEvent(items, { t: "text", delta: "記録しました。" });
  assert.equal(items.length, 4, "text after a tool card starts a new item");
  items = applyStreamEvent(items, { t: "done", threadId: ID, messageIds: [] });
  assert.equal(items[1].kind === "assistant" && items[1].endOfReply, false);
  assert.equal(items[3].kind === "assistant" && items[3].endOfReply, true);
});

test("live: approval then its skipped result; setToolState", () => {
  let items = applyStreamEvent([], { t: "approval_required", id: "t1", name: "delete_insight", input: {}, summary: "Delete an insight permanently" });
  assert.equal(items[0].kind === "tool" && items[0].state, "approval");
  items = setToolState(items, "t1", "running");
  items = applyStreamEvent(items, { t: "tool_result", id: "t1", summary: "Skipped: Delete an insight permanently", isError: false, undo: false });
  assert.equal(items[0].kind === "tool" && items[0].state, "skipped");
  items = setToolState(items, "t1", "undone");
  assert.equal(items[0].kind === "tool" && items[0].undoable, false);
  assert.equal(applyStreamEvent(items, { t: "error", message: "x" }), items);
});

test("view: an about line stays hidden; save-as-note anchors to the nearest selection before the answer", () => {
  const rows: StoredMessage[] = [
    { id: "r1", role: "user", content: [text("「高いでした」 (chars 3–8)\n\n[Hub: about] About the correction on 「高いでした」\n\nなぜ？")] },
    { id: "r2", role: "assistant", content: [text("い形容詞です。")] },
    { id: "r3", role: "user", content: [text("ほかの例は？")] },
    { id: "r4", role: "assistant", content: [text("寒かったです。")] },
    { id: "r5", role: "user", content: [text("「公園」 (chars 20–22)\n\n意味は？")] },
    { id: "r6", role: "assistant", content: [text("park です。")] },
  ];
  const items = toViewItems(rows);
  assert.deepEqual(items[0], { kind: "user", id: "r1:0", text: "なぜ？", selection: { quote: "高いでした", start: 3, end: 8 } });
  assert.deepEqual(selectionBefore(items, "r2:0"), { quote: "高いでした", start: 3, end: 8 });
  assert.deepEqual(selectionBefore(items, "r4:0"), { quote: "高いでした", start: 3, end: 8 });
  assert.deepEqual(selectionBefore(items, "r6:0"), { quote: "公園", start: 20, end: 22 });
  assert.equal(selectionBefore(toViewItems([{ id: "a", role: "user", content: [text("hi")] }, { id: "b", role: "assistant", content: [text("yo")] }]), "b:0"), null);
});

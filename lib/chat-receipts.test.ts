import { test } from "node:test";
import assert from "node:assert/strict";
import { humanizeTool, summarizeIntent, summarizeToolCall, summarizeToolError, undoFor } from "./chat-receipts.ts";

const json = (v: unknown) => JSON.stringify(v, null, 2);
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

test("summary: queue_vocab names the words; bumped-only says seen again", () => {
  const input = { words: [{ text: "食べる" }] };
  assert.equal(summarizeToolCall("queue_vocab", input, json({ queued: 1, bumped: 0, words: [] })), "Queued 食べる");
  assert.equal(summarizeToolCall("queue_vocab", input, json({ queued: 0, bumped: 1, words: [] })), "Seen again 食べる");
  const many = { words: ["一", "二", "三", "四", "五"].map((text) => ({ text })) };
  assert.equal(summarizeToolCall("queue_vocab", many, "{}"), "Queued 一, 二 and 3 more");
  assert.equal(summarizeToolCall("queue_vocab", {}, "{}"), "Queued 0 words");
});

test("summary: writes and lookups", () => {
  assert.equal(summarizeToolCall("log_insight", { text: "x" }, json({ id: ID1 })), "Logged insight");
  assert.equal(summarizeToolCall("log_study", { activity: "reading", minutes: 20 }, "{}"), "Logged 20 min reading");
  assert.equal(summarizeToolCall("log_study", { activity: "review" }, "{}"), "Logged review");
  assert.equal(summarizeToolCall("log_attempts", { attempts: [{}, {}] }, "{}"), "Logged 2 attempts");
  assert.equal(summarizeToolCall("update_vocab_queue", { ids: [ID1], status: "known" }, "{}"), "Updated 1 queue row → known");
  assert.equal(summarizeToolCall("get_readiness", {}, "{}"), "Looked up readiness");
  assert.equal(summarizeToolCall("get_vocab_queue", {}, "{}"), "Looked up vocab queue");
  assert.equal(summarizeToolCall("list_sources", {}, "{}"), "Looked up sources");
  assert.equal(summarizeToolCall("memory_recall", {}, "{}"), "Searched memory");
  assert.equal(summarizeToolCall("brand_new_tool", {}, "not json"), "Brand new tool");
});

test("summary: input that is not an object does not throw", () => {
  assert.equal(summarizeToolCall("queue_vocab", null, ""), "Queued 0 words");
  assert.equal(summarizeToolCall("log_study", "x", ""), "Logged study");
});

test("error summary: tool name and the first line, clipped", () => {
  assert.equal(summarizeToolError("log_study", "Unknown source: foo\nValid: a, b"), "Log study failed: Unknown source: foo");
  assert.equal(summarizeToolError("x", ""), "X failed");
  assert.ok(summarizeToolError("x", "e".repeat(200)).endsWith("…"));
});

test("intent: hard-to-undo calls describe what they will change", () => {
  assert.equal(summarizeIntent("delete_insight", { insight_id: ID1 }), "Delete an insight permanently");
  assert.equal(summarizeIntent("update_session", { session_id: ID1, mode: "lesson" }), "Change a logged session (mode)");
  assert.equal(summarizeIntent("update_attempt", { session_id: ID1, number: 3, correct: true }), "Change logged attempt 3 (correct)");
  assert.equal(summarizeIntent("relink_tags", {}), "Relink every unresolved tag to the library");
});

test("undo: queue_vocab skips only the rows the call created", () => {
  const result = json({
    queued: 1,
    bumped: 1,
    words: [
      { id: ID1, text: "食べる", created: true },
      { id: ID2, text: "飲む", created: false },
    ],
  });
  assert.deepEqual(undoFor("queue_vocab", {}, result), { tool: "update_vocab_queue", input: { ids: [ID1], status: "skipped" } });
  assert.equal(undoFor("queue_vocab", {}, json({ queued: 0, bumped: 1, words: [{ id: ID2, created: false }] })), null);
});

test("undo: log_insight deletes the returned id; others have none", () => {
  assert.deepEqual(undoFor("log_insight", {}, json({ id: ID1, linkedItems: 0, unresolvedItems: [] })), {
    tool: "delete_insight",
    input: { insight_id: ID1 },
  });
  assert.equal(undoFor("log_insight", {}, "boom"), null);
  assert.equal(undoFor("log_study", {}, json({ id: ID1 })), null);
  assert.equal(undoFor("get_readiness", {}, "{}"), null);
});

test("humanizeTool", () => {
  assert.equal(humanizeTool("get_weakness_report"), "Get weakness report");
  assert.equal(humanizeTool("vocab_queue", false), "vocab queue");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import type { BetaMessage, BetaMessageParam, BetaRawMessageStreamEvent } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { runAgentLoop, type LoopDeps, type ModelStream } from "./chat-loop.ts";
import { SKIPPED_BY_LEARNER } from "./chat-core.ts";
import type { ChatContentBlock, ChatRole, ChatStreamEvent } from "./types.ts";

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };

/** A stubbed model turn: text deltas streamed, then the assembled message. */
function turn(blocks: Block[], stop: BetaMessage["stop_reason"]): ModelStream {
  const events = blocks.flatMap((b, index): BetaRawMessageStreamEvent[] =>
    b.type === "text"
      ? Array.from(b.text).map((ch) => ({ type: "content_block_delta", index, delta: { type: "text_delta", text: ch } }) as BetaRawMessageStreamEvent)
      : [],
  );
  return {
    async *[Symbol.asyncIterator]() {
      for (const e of events) yield e;
    },
    async finalMessage() {
      return { content: blocks, stop_reason: stop } as unknown as BetaMessage;
    },
  };
}

function harness(turns: ModelStream[], tools: Record<string, (input: unknown) => { text: string; isError: boolean }> = {}) {
  const emitted: ChatStreamEvent[] = [];
  const stored: { role: ChatRole; content: ChatContentBlock[] }[] = [];
  const sent: BetaMessageParam[][] = [];
  const calls: string[] = [];
  let i = 0;
  const deps: LoopDeps = {
    openStream(messages) {
      sent.push(structuredClone(messages));
      const t = turns[i++];
      if (!t) throw new Error("no more stubbed turns");
      return t;
    },
    async callTool(name, input) {
      calls.push(name);
      return tools[name]?.(input) ?? { text: "{}", isError: false };
    },
    async persist(role, content) {
      stored.push({ role, content });
      return `m${stored.length}`;
    },
    emit: (e) => emitted.push(e),
  };
  return { deps, emitted, stored, sent, calls };
}

const user = (text: string): BetaMessageParam => ({ role: "user", content: [{ type: "text", text }] });

test("loop: text streams as deltas, the turn is stored, done on end_turn", async () => {
  const h = harness([turn([{ type: "text", text: "はい" }], "end_turn")]);
  const r = await runAgentLoop([user("hi")], h.deps);
  assert.equal(r.stop, "end_turn");
  assert.deepEqual(r.messageIds, ["m1"]);
  assert.deepEqual(h.emitted, [
    { t: "text", delta: "は" },
    { t: "text", delta: "い" },
  ]);
  assert.equal(h.stored[0].role, "assistant");
});

test("loop: a reversible tool runs at once, gets a receipt, and the result goes back to the model", async () => {
  const insight = JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" });
  const h = harness(
    [
      turn([{ type: "text", text: "ok" }, { type: "tool_use", id: "tu1", name: "log_insight", input: { text: "x" } }], "tool_use"),
      turn([{ type: "text", text: "done" }], "end_turn"),
    ],
    { log_insight: () => ({ text: insight, isError: false }) },
  );
  const r = await runAgentLoop([user("log it")], h.deps);
  assert.equal(r.stop, "end_turn");
  assert.deepEqual(h.calls, ["log_insight"]);
  assert.deepEqual(
    h.emitted.filter((e) => e.t !== "text"),
    [
      { t: "tool_start", id: "tu1", name: "log_insight", input: { text: "x" } },
      { t: "tool_result", id: "tu1", summary: "Logged insight", isError: false, undo: true },
    ],
  );
  assert.deepEqual(h.stored.map((s) => s.role), ["assistant", "user", "assistant"]);
  assert.deepEqual(h.stored[1].content, [{ type: "tool_result", tool_use_id: "tu1", content: insight }]);
  const second = h.sent[1];
  assert.equal(second.length, 3);
  assert.equal((second[2].content as { type: string }[])[0].type, "tool_result");
});

test("loop: a tool error is passed back with is_error and an error receipt", async () => {
  const h = harness(
    [turn([{ type: "tool_use", id: "tu1", name: "log_study", input: {} }], "tool_use"), turn([{ type: "text", text: "sorry" }], "end_turn")],
    { log_study: () => ({ text: "Unknown source: x", isError: true }) },
  );
  await runAgentLoop([user("log")], h.deps);
  const receipt = h.emitted.find((e) => e.t === "tool_result");
  assert.deepEqual(receipt, { t: "tool_result", id: "tu1", summary: "Log study failed: Unknown source: x", isError: true, undo: false });
  assert.deepEqual(h.stored[1].content, [{ type: "tool_result", tool_use_id: "tu1", content: "Unknown source: x", is_error: true }]);
});

test("loop: a hard-to-undo tool is not run; reversible siblings run; approval is requested and the loop stops", async () => {
  const h = harness([
    turn(
      [
        { type: "tool_use", id: "tu1", name: "delete_insight", input: { insight_id: "x" } },
        { type: "tool_use", id: "tu2", name: "get_readiness", input: {} },
      ],
      "tool_use",
    ),
  ]);
  const r = await runAgentLoop([user("delete it")], h.deps);
  assert.equal(r.stop, "approval");
  assert.deepEqual(h.calls, ["get_readiness"]);
  const last = h.emitted[h.emitted.length - 1];
  assert.deepEqual(last, { t: "approval_required", id: "tu1", name: "delete_insight", input: { insight_id: "x" }, summary: "Delete an insight permanently" });
  assert.deepEqual(h.stored.map((s) => s.role), ["assistant", "user"]);
  assert.equal(h.sent.length, 1);
});

test("loop: stops at maxTurns; aborted before a turn stops without calling the model", async () => {
  const loopTurn = () => turn([{ type: "tool_use", id: `tu${Math.random()}`, name: "get_readiness", input: {} }], "tool_use");
  const h = harness([loopTurn(), loopTurn(), loopTurn()]);
  const r = await runAgentLoop([user("go")], { ...h.deps, maxTurns: 2 });
  assert.equal(r.stop, "max_turns");
  assert.equal(h.sent.length, 2);

  const ac = new AbortController();
  ac.abort();
  const h2 = harness([turn([{ type: "text", text: "x" }], "end_turn")]);
  const r2 = await runAgentLoop([user("go")], { ...h2.deps, signal: ac.signal });
  assert.equal(r2.stop, "aborted");
  assert.equal(h2.sent.length, 0);
});

test("loop: max_tokens and refusal end the loop with that reason", async () => {
  const h = harness([turn([{ type: "text", text: "…" }], "max_tokens")]);
  assert.equal((await runAgentLoop([user("x")], h.deps)).stop, "max_tokens");
  const h2 = harness([turn([], "refusal")]);
  assert.equal((await runAgentLoop([user("x")], h2.deps)).stop, "refusal");
});

test("skip text is what the model is told", () => {
  assert.match(SKIPPED_BY_LEARNER, /skipped/);
});

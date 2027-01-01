/**
 * The tutor's agent loop, with its effects injected (model stream, tool calls, persistence,
 * the event sink) so it runs against a stubbed stream in tests. Rules (plan 11, "Acting"):
 * reversible tools run at once and get a receipt; HARD_TO_UNDO tools stop the loop with an
 * approval request; every model turn and every tool result is persisted as it happens, so a
 * dropped connection loses at most the text of the turn in flight.
 */
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageParam,
  BetaRawMessageStreamEvent,
  BetaToolUseBlockParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { HARD_TO_UNDO, MAX_TURNS_PER_REQUEST, SKIPPED_BY_LEARNER, toolResultBlock } from "./chat-core.ts";
import { summarizeIntent, summarizeToolCall, summarizeToolError, undoFor } from "./chat-receipts.ts";
import type { ChatContentBlock, ChatRole, ChatStreamEvent } from "./types.ts";

/** What the loop needs of the SDK's MessageStream: its raw events, then the assembled message. */
export interface ModelStream extends AsyncIterable<BetaRawMessageStreamEvent> {
  finalMessage(): Promise<BetaMessage>;
}

export interface LoopDeps {
  openStream(messages: BetaMessageParam[]): ModelStream;
  callTool(name: string, input: unknown): Promise<{ text: string; isError: boolean }>;
  /** Stores one row and returns its id. */
  persist(role: ChatRole, content: ChatContentBlock[]): Promise<string>;
  emit(event: ChatStreamEvent): void;
  signal?: AbortSignal;
  maxTurns?: number;
}

export type LoopStop = "end_turn" | "approval" | "aborted" | "max_turns" | "max_tokens" | "refusal";

export interface LoopResult {
  stop: LoopStop;
  messageIds: string[];
}

/** Response blocks are replayed as params unchanged (text, thinking, tool_use, compaction). */
function asStored(content: BetaContentBlock[]): ChatContentBlock[] {
  return content as unknown as ChatContentBlock[];
}

/**
 * Runs the calls of one assistant turn in order: reversible ones execute (one persisted row
 * per result), hard-to-undo ones are left pending. Returns the result blocks and the pending
 * calls; the caller asks about the first pending one.
 */
export async function runToolUses(
  uses: BetaToolUseBlockParam[],
  deps: Pick<LoopDeps, "callTool" | "persist" | "emit">,
  messageIds: string[],
): Promise<{ results: ChatContentBlock[]; pending: BetaToolUseBlockParam[] }> {
  const results: ChatContentBlock[] = [];
  const pending: BetaToolUseBlockParam[] = [];
  for (const use of uses) {
    if (HARD_TO_UNDO.has(use.name)) {
      pending.push(use);
      continue;
    }
    deps.emit({ t: "tool_start", id: use.id, name: use.name, input: use.input });
    const block = await executeToolUse(use, deps);
    results.push(block.result);
    messageIds.push(await deps.persist("user", [block.result]));
  }
  return { results, pending };
}

/** One call (or a skip) → its tool_result block, with the receipt event emitted. */
export async function executeToolUse(
  use: BetaToolUseBlockParam,
  deps: Pick<LoopDeps, "callTool" | "emit">,
  opts: { skip?: boolean } = {},
): Promise<{ result: ChatContentBlock }> {
  if (opts.skip) {
    deps.emit({ t: "tool_result", id: use.id, summary: `Skipped: ${summarizeIntent(use.name, use.input)}`, isError: false, undo: false });
    return { result: toolResultBlock(use.id, SKIPPED_BY_LEARNER, false) };
  }
  const { text, isError } = await deps.callTool(use.name, use.input);
  const summary = isError ? summarizeToolError(use.name, text) : summarizeToolCall(use.name, use.input, text);
  const undo = !isError && undoFor(use.name, use.input, text) !== null;
  deps.emit({ t: "tool_result", id: use.id, summary, isError, undo });
  return { result: toolResultBlock(use.id, text, isError) };
}

export function emitApproval(use: BetaToolUseBlockParam, emit: LoopDeps["emit"]): void {
  emit({ t: "approval_required", id: use.id, name: use.name, input: use.input, summary: summarizeIntent(use.name, use.input) });
}

/**
 * The loop proper. `history` is the whole conversation so far, ending with a user message
 * (the learner's text, or tool results); it is extended in place as turns happen.
 */
export async function runAgentLoop(history: BetaMessageParam[], deps: LoopDeps, messageIds: string[] = []): Promise<LoopResult> {
  const maxTurns = deps.maxTurns ?? MAX_TURNS_PER_REQUEST;
  for (let turn = 0; turn < maxTurns; turn++) {
    if (deps.signal?.aborted) return { stop: "aborted", messageIds };
    const stream = deps.openStream(history);
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
        deps.emit({ t: "text", delta: ev.delta.text });
      }
    }
    const message = await stream.finalMessage();
    const content = asStored(message.content);
    messageIds.push(await deps.persist("assistant", content));
    history.push({ role: "assistant", content });

    const uses = content.filter((b): b is BetaToolUseBlockParam => b.type === "tool_use");
    if (message.stop_reason !== "tool_use" || uses.length === 0) {
      const stop: LoopStop = message.stop_reason === "max_tokens" ? "max_tokens" : message.stop_reason === "refusal" ? "refusal" : "end_turn";
      return { stop, messageIds };
    }

    const { results, pending } = await runToolUses(uses, deps, messageIds);
    if (results.length) history.push({ role: "user", content: results });
    if (pending.length) {
      emitApproval(pending[0], deps.emit);
      return { stop: "approval", messageIds };
    }
  }
  return { stop: "max_turns", messageIds };
}

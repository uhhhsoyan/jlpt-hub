/**
 * The chat routes' engine: one streamed NDJSON response per request that runs the agent loop
 * (lib/chat-loop.ts) against Claude with the in-process MCP tools, persisting as it goes.
 * POST /api/chat (a learner message) and POST /api/chat/approve (a pending call) share it.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam, BetaTextBlockParam, BetaTool, BetaToolUseBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { appendMessage, loadEntryContext, loadMessages } from "@/lib/chat";
import {
  buildSystemPrompt,
  encodeEvent,
  entryContextText,
  pendingToolUses,
  SUPERSEDED_BY_MESSAGE,
  toApiMessages,
  toolResultBlock,
  userMessageText,
} from "@/lib/chat-core";
import { emitApproval, executeToolUse, runAgentLoop, runToolUses, type LoopDeps, type ModelStream } from "@/lib/chat-loop";
import { createToolBridge, type ToolBridge } from "@/lib/chat-tools";
import type { ChatThreadRow } from "@/lib/db/schema";
import { DEFAULT_MODEL } from "@/lib/models";
import { loadServedInstructions } from "@/lib/served-instructions";
import type { ChatContentBlock, ChatRole, ChatSelection, ChatStreamEvent } from "@/lib/types";

/** Reused across calls; constructed lazily so a missing key doesn't break the build. */
let _client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!_client) _client = new Anthropic(); // reads ANTHROPIC_API_KEY from env
  return _client;
}

/** Server-side compaction (beta): long threads are summarised by the API, the block kept in content. */
const COMPACTION_BETA = "compact-2026-01-12";
const CHAT_MAX_TOKENS = 8000;

function openModelStream(system: BetaTextBlockParam[], tools: BetaTool[], signal: AbortSignal) {
  return (messages: BetaMessageParam[]): ModelStream =>
    getClient().beta.messages.stream(
      {
        model: DEFAULT_MODEL,
        max_tokens: CHAT_MAX_TOKENS,
        system,
        tools,
        messages,
        output_config: { effort: "medium" },
        betas: [COMPACTION_BETA],
        context_management: { edits: [{ type: "compact_20260112" }] },
      },
      { signal },
    );
}

async function systemFor(thread: ChatThreadRow): Promise<BetaTextBlockParam[]> {
  const { instructions } = await loadServedInstructions();
  let contextText: string | null = null;
  if (thread.contextKind === "journal_entry" && thread.contextId) {
    const ctx = await loadEntryContext(thread.contextId);
    contextText = ctx ? entryContextText(ctx) : "## The attached journal entry\n\nThis thread was about a journal entry that has since been deleted.";
  }
  return buildSystemPrompt(instructions, contextText);
}

interface RunContext {
  emit(event: ChatStreamEvent): void;
  signal: AbortSignal;
  bridge: () => Promise<ToolBridge>;
  persist(role: ChatRole, content: ChatContentBlock[]): Promise<string>;
  messageIds: string[];
}

/**
 * Wraps a run in the NDJSON response: the emitter, an AbortSignal tied to the client going
 * away, one lazily created tool bridge closed at the end, `done` or `error` as the last line.
 */
function ndjsonResponse(request: Request, thread: ChatThreadRow, run: (ctx: RunContext) => Promise<void>): Response {
  const abort = new AbortController();
  const onClientGone = () => abort.abort();
  request.signal.addEventListener("abort", onClientGone, { once: true });
  const encoder = new TextEncoder();
  const baseUrl = new URL(request.url).origin;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (event: ChatStreamEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(encodeEvent(event)));
        } catch {
          open = false;
        }
      };
      let bridge: Promise<ToolBridge> | null = null;
      const messageIds: string[] = [];
      const ctx: RunContext = {
        emit,
        signal: abort.signal,
        bridge: () => (bridge ??= createToolBridge(baseUrl)),
        persist: (role, content) => appendMessage(thread.id, role, content),
        messageIds,
      };
      try {
        await run(ctx);
        emit({ t: "done", threadId: thread.id, messageIds });
      } catch (e) {
        if (!abort.signal.aborted) {
          const message = e instanceof Error ? e.message : String(e);
          emit({ t: "error", message });
        }
      } finally {
        request.signal.removeEventListener("abort", onClientGone);
        if (bridge) await (await (bridge as Promise<ToolBridge>).catch(() => null))?.close();
        open = false;
        try {
          controller.close();
        } catch {
          // already closed by a cancel
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}

async function loopDeps(ctx: RunContext, thread: ChatThreadRow): Promise<LoopDeps> {
  const [system, bridge] = await Promise.all([systemFor(thread), ctx.bridge()]);
  return {
    openStream: openModelStream(system, bridge.tools, ctx.signal),
    callTool: (name, input) => bridge.call(name, input),
    persist: ctx.persist,
    emit: ctx.emit,
    signal: ctx.signal,
  };
}

/** POST /api/chat: store the learner's message (closing any call left pending), then run the loop. */
export function respondToMessage(
  request: Request,
  thread: ChatThreadRow,
  input: { message: string; selection: ChatSelection | null; about: string | null; created: boolean },
): Response {
  return ndjsonResponse(request, thread, async (ctx) => {
    if (input.created) ctx.emit({ t: "thread", threadId: thread.id, title: thread.title });
    const rows = await loadMessages(thread.id);
    const pending = pendingToolUses(rows);
    const added: { id: string; role: ChatRole; content: ChatContentBlock[] }[] = [];
    if (pending.length) {
      const content = pending.map((u) => toolResultBlock(u.id, SUPERSEDED_BY_MESSAGE, false));
      const id = await ctx.persist("user", content);
      ctx.messageIds.push(id);
      added.push({ id, role: "user", content });
    }
    const content: ChatContentBlock[] = [{ type: "text", text: userMessageText(input.message, input.selection, input.about) }];
    const id = await ctx.persist("user", content);
    ctx.messageIds.push(id);
    added.push({ id, role: "user", content });

    const deps = await loopDeps(ctx, thread);
    await runAgentLoop(toApiMessages([...rows, ...added]), deps, ctx.messageIds);
  });
}

/** The pending call named by toolUseId, or null when it is not pending (already answered, or unknown). */
export async function findPending(threadId: string, toolUseId: string): Promise<BetaToolUseBlockParam | null> {
  const rows = await loadMessages(threadId);
  return pendingToolUses(rows).find((u) => u.id === toolUseId) ?? null;
}

/** POST /api/chat/approve: run or skip the pending call, then carry on as the loop would have. */
export function respondToApproval(request: Request, thread: ChatThreadRow, input: { toolUseId: string; approve: boolean }): Response {
  return ndjsonResponse(request, thread, async (ctx) => {
    const rows = await loadMessages(thread.id);
    const pending = pendingToolUses(rows);
    const use = pending.find((u) => u.id === input.toolUseId);
    if (!use) throw new Error("That call is no longer waiting for approval.");
    const bridge = await ctx.bridge();
    const deps = { callTool: (name: string, args: unknown) => bridge.call(name, args), emit: ctx.emit, persist: ctx.persist };

    const { result } = await executeToolUse(use, deps, { skip: !input.approve });
    ctx.messageIds.push(await ctx.persist("user", [result]));

    const rest = pending.filter((u) => u.id !== use.id);
    const { pending: stillPending } = await runToolUses(rest, deps, ctx.messageIds);
    if (stillPending.length) {
      emitApproval(stillPending[0], ctx.emit);
      return;
    }
    const all = await loadMessages(thread.id);
    await runAgentLoop(toApiMessages(all), await loopDeps(ctx, thread), ctx.messageIds);
  });
}

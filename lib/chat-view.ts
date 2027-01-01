/**
 * Stored chat rows → what the tutor panel renders: the learner's messages (with the selection
 * chip parsed back out), the tutor's text, and one receipt per tool call with its state.
 * Pure and client-safe; the panel extends the same items as stream events arrive.
 */
import {
  HARD_TO_UNDO,
  parseHubNote,
  parseUserText,
  pendingToolUses,
  SKIPPED_BY_LEARNER,
  SUPERSEDED_BY_MESSAGE,
  toolResultText,
  type StoredMessage,
} from "./chat-core.ts";
import { summarizeIntent, summarizeToolCall, summarizeToolError, undoFor } from "./chat-receipts.ts";
import type { ChatSelection, ChatStreamEvent } from "./types.ts";

/**
 * running: called, no result yet (live only) · done / error: result back · approval: waits for
 * Approve / Skip · skipped: not run (skipped, or superseded by a new message) · undone: the
 * learner pressed Undo · interrupted: no result and not waiting (the connection dropped).
 */
export type ToolState = "running" | "done" | "error" | "approval" | "skipped" | "undone" | "interrupted";

export type ViewItem =
  | { kind: "user"; id: string; text: string; selection: ChatSelection | null }
  | { kind: "assistant"; id: string; text: string; endOfReply: boolean }
  | { kind: "tool"; id: string; name: string; input: unknown; state: ToolState; summary: string; undoable: boolean };

export function toViewItems(rows: StoredMessage[]): ViewItem[] {
  const items: ViewItem[] = [];
  const tools = new Map<string, Extract<ViewItem, { kind: "tool" }>>();
  const waiting = new Set(pendingToolUses(rows).map((u) => u.id));

  for (const row of rows) {
    if (row.role === "assistant") {
      row.content.forEach((block, i) => {
        if (block.type === "text" && block.text.trim()) {
          const last = items[items.length - 1];
          if (last?.kind === "assistant" && last.id.startsWith(`${row.id}:`)) last.text += `\n\n${block.text}`;
          else items.push({ kind: "assistant", id: `${row.id}:${i}`, text: block.text, endOfReply: false });
        } else if (block.type === "tool_use") {
          const item: Extract<ViewItem, { kind: "tool" }> = {
            kind: "tool",
            id: block.id,
            name: block.name,
            input: block.input,
            state: waiting.has(block.id) && HARD_TO_UNDO.has(block.name) ? "approval" : "interrupted",
            summary: summarizeIntent(block.name, block.input),
            undoable: false,
          };
          tools.set(block.id, item);
          items.push(item);
        }
      });
      continue;
    }
    row.content.forEach((block, i) => {
      if (block.type === "tool_result") {
        const item = tools.get(block.tool_use_id);
        if (!item) return;
        const text = toolResultText(block);
        if (text === SKIPPED_BY_LEARNER || text === SUPERSEDED_BY_MESSAGE) {
          item.state = "skipped";
          item.summary = `Skipped: ${summarizeIntent(item.name, item.input)}`;
        } else if (block.is_error) {
          item.state = "error";
          item.summary = summarizeToolError(item.name, text);
        } else {
          item.state = "done";
          item.summary = summarizeToolCall(item.name, item.input, text);
          item.undoable = undoFor(item.name, item.input, text) !== null;
        }
      } else if (block.type === "text") {
        const note = parseHubNote(block.text);
        if (note) {
          const item = tools.get(note.toolUseId);
          if (item) {
            item.state = "undone";
            item.undoable = false;
          }
          return;
        }
        markEndOfReply(items);
        const { selection, message } = parseUserText(block.text);
        items.push({ kind: "user", id: `${row.id}:${i}`, text: message, selection });
      }
    });
  }
  markEndOfReply(items);
  return items;
}

/** The tutor's last text before the learner speaks again carries "Save as insight". */
export function markEndOfReply(items: ViewItem[]): void {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "user") return;
    if (it.kind === "assistant") {
      it.endOfReply = true;
      return;
    }
  }
}

/** Presets by scope (plan 11, "Context"): what the chip row offers. */
export function presetsFor(hasContext: boolean, selection: ChatSelection | null): string[] {
  if (selection) {
    const quote = selection.quote.trim();
    const isWord = Array.from(quote).length <= 8 && !/[\s。、！？!?.,]/.test(quote);
    return isWord ? ["意味は？", "例文をもう一つ", "読み方は？"] : ["なぜ違う？", "ほかの言い方", "この直し方でいい？"];
  }
  if (hasContext) return ["この日記、全体的にどう？", "何を練習すればいい？", "この日記からクイズして"];
  return ["今週の弱点は？", "クイズして", "単語キューに何がある？"];
}

/**
 * The selection a saved answer anchors to ("Save as note"): the nearest learner message before
 * it that carried one, so a thread opened from a selection anchors there and a later question
 * on another span anchors to that span. Null when no message before it had a selection.
 */
export function selectionBefore(items: ViewItem[], itemId: string): ChatSelection | null {
  const at = items.findIndex((i) => i.id === itemId);
  for (let i = (at === -1 ? items.length : at) - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "user" && it.selection) return it.selection;
  }
  return null;
}

/** The editable text "Save as insight" starts from: the answer, trimmed and clipped. */
export function insightDraft(text: string, max = 600): string {
  const flat = text.trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

// ---- Live updates ----------------------------------------------------------------------------

/** Ids of items the panel adds before the server has stored them. */
export const LIVE_PREFIX = "live:";

/** One stream event applied to the rendered items (immutable). `thread` and `error` change nothing here. */
export function applyStreamEvent(items: ViewItem[], event: ChatStreamEvent): ViewItem[] {
  switch (event.t) {
    case "text": {
      const last = items[items.length - 1];
      if (last?.kind === "assistant" && last.id.startsWith(LIVE_PREFIX)) {
        return [...items.slice(0, -1), { ...last, text: last.text + event.delta }];
      }
      return [...items, { kind: "assistant", id: `${LIVE_PREFIX}${items.length}`, text: event.delta, endOfReply: false }];
    }
    case "tool_start":
      return upsertTool(items, event.id, () => ({
        kind: "tool",
        id: event.id,
        name: event.name,
        input: event.input,
        state: "running",
        summary: summarizeIntent(event.name, event.input),
        undoable: false,
      }), (t) => ({ ...t, state: "running" }));
    case "tool_result": {
      const state: ToolState = event.summary.startsWith("Skipped: ") ? "skipped" : event.isError ? "error" : "done";
      return upsertTool(
        items,
        event.id,
        () => ({ kind: "tool", id: event.id, name: "", input: {}, state, summary: event.summary, undoable: event.undo }),
        (t) => ({ ...t, state, summary: event.summary, undoable: event.undo }),
      );
    }
    case "approval_required":
      return upsertTool(
        items,
        event.id,
        () => ({ kind: "tool", id: event.id, name: event.name, input: event.input, state: "approval", summary: event.summary, undoable: false }),
        (t) => ({ ...t, state: "approval", summary: event.summary }),
      );
    case "done": {
      const next = items.map((i) => ({ ...i }));
      markEndOfReply(next);
      return next;
    }
    default:
      return items;
  }
}

type ToolItem = Extract<ViewItem, { kind: "tool" }>;

function upsertTool(items: ViewItem[], id: string, create: () => ToolItem, update: (t: ToolItem) => ToolItem): ViewItem[] {
  const at = items.findIndex((i) => i.kind === "tool" && i.id === id);
  if (at === -1) return [...items, create()];
  return items.map((it, i) => (i === at && it.kind === "tool" ? update(it) : it));
}

/** A receipt's state set by the panel (Approve pressed → running; Undo done → undone). */
export function setToolState(items: ViewItem[], id: string, state: ToolState, summary?: string): ViewItem[] {
  return items.map((it) =>
    it.kind === "tool" && it.id === id ? { ...it, state, undoable: state === "done" ? it.undoable : false, summary: summary ?? it.summary } : it,
  );
}

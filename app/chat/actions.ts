"use server";

import { revalidatePath } from "next/cache";
import { requireActionSession } from "@/lib/auth";
import { appendMessage, deleteThread, getThread, listThreads, loadMessages, renameThread, threadSummary } from "@/lib/chat";
import { hubNoteText, isUuid, toolResultText } from "@/lib/chat-core";
import { summarizeToolCall, undoFor } from "@/lib/chat-receipts";
import { createToolBridge } from "@/lib/chat-tools";
import { toViewItems, type ViewItem } from "@/lib/chat-view";
import { isChatContextKind, type ChatContextKind, type ThreadSummary } from "@/lib/types";

/**
 * The tutor's server actions (docs/plans/11-journal-v2.md, phase C). Every one is gated;
 * the streaming conversation itself goes through POST /api/chat, not an action.
 */

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const MAX_TITLE_CHARS = 80;
const MAX_INSIGHT_CHARS = 2000;

function failure(e: unknown): { ok: false; error: string } {
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
}

/** Threads, newest activity first; only an entry's when a context is given. */
export async function listThreadsAction(context?: { kind: ChatContextKind; id: string }): Promise<ThreadSummary[]> {
  await requireActionSession();
  if (context && (!isChatContextKind(context.kind) || !isUuid(context.id))) return [];
  return listThreads(context ? { contextKind: context.kind, contextId: context.id } : {});
}

/** One thread and its rendered history, or null when it is gone. */
export async function loadThreadAction(threadId: string): Promise<{ thread: ThreadSummary; items: ViewItem[] } | null> {
  await requireActionSession();
  if (!isUuid(threadId)) return null;
  const thread = await getThread(threadId);
  if (!thread) return null;
  return { thread: threadSummary(thread), items: toViewItems(await loadMessages(threadId)) };
}

export async function renameThreadAction(threadId: string, title: string): Promise<ActionResult> {
  await requireActionSession();
  const clean = title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS);
  if (!isUuid(threadId) || !clean) return { ok: false, error: "A title is required." };
  if (!(await renameThread(threadId, clean))) return { ok: false, error: "No such thread." };
  revalidatePath("/chat");
  return { ok: true };
}

export async function deleteThreadAction(threadId: string): Promise<ActionResult> {
  await requireActionSession();
  if (!isUuid(threadId) || !(await deleteThread(threadId))) return { ok: false, error: "No such thread." };
  revalidatePath("/chat");
  return { ok: true };
}

/** "Save as insight": log_insight through the same tools the tutor uses, marked as from the Hub. */
export async function saveInsightAction(text: string, tags: string[] = []): Promise<ActionResult<{ id: string }>> {
  await requireActionSession();
  const clean = text.trim();
  if (!clean) return { ok: false, error: "The insight is empty." };
  if (clean.length > MAX_INSIGHT_CHARS) return { ok: false, error: `Keep it under ${MAX_INSIGHT_CHARS} characters.` };
  const bridge = await createToolBridge(null);
  try {
    const out = await bridge.call("log_insight", { text: clean, tags: tags.filter(Boolean).slice(0, 8), source: "hub" });
    if (out.isError) return { ok: false, error: out.text };
    const id = (JSON.parse(out.text) as { id?: unknown }).id;
    revalidatePath("/insights");
    return { ok: true, id: typeof id === "string" ? id : "" };
  } catch (e) {
    return failure(e);
  } finally {
    await bridge.close();
  }
}

/**
 * Undo on a receipt. The inverse call is recomputed from the stored call and result (never
 * taken from the client), run, and noted in the thread so the tutor knows it happened.
 */
export async function undoToolCallAction(threadId: string, toolUseId: string): Promise<ActionResult<{ summary: string }>> {
  await requireActionSession();
  if (!isUuid(threadId) || !toolUseId) return { ok: false, error: "No such call." };
  const rows = await loadMessages(threadId);
  const use = rows.flatMap((r) => r.content).find((b) => b.type === "tool_use" && b.id === toolUseId);
  const result = rows.flatMap((r) => r.content).find((b) => b.type === "tool_result" && b.tool_use_id === toolUseId);
  if (!use || use.type !== "tool_use" || !result || result.type !== "tool_result" || result.is_error) {
    return { ok: false, error: "That call has nothing to undo." };
  }
  const item = toViewItems(rows).find((i) => i.kind === "tool" && i.id === toolUseId);
  if (item?.kind === "tool" && item.state === "undone") return { ok: false, error: "Already undone." };
  const resultText = toolResultText(result);
  const undo = undoFor(use.name, use.input, resultText);
  if (!undo) return { ok: false, error: "That call cannot be undone from here." };

  const bridge = await createToolBridge(null);
  try {
    const out = await bridge.call(undo.tool, undo.input);
    if (out.isError) return { ok: false, error: out.text };
    const summary = summarizeToolCall(use.name, use.input, resultText);
    await appendMessage(threadId, "user", [{ type: "text", text: hubNoteText("undid", toolUseId, summary) }]);
    return { ok: true, summary };
  } catch (e) {
    return failure(e);
  } finally {
    await bridge.close();
  }
}

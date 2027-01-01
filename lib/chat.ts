/**
 * The tutor's storage (chat_threads, chat_messages) and the entry context it attaches. Rows
 * are append-only: a turn that spans several rows is merged when replayed (lib/chat-core.ts).
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { chatMessages, chatThreads, type ChatThreadRow } from "@/lib/db/schema";
import type { EntryContext, StoredMessage } from "@/lib/chat-core";
import { getEntryPage } from "@/lib/journal";
import type { ChatContentBlock, ChatContextKind, ChatRole, ThreadSummary } from "@/lib/types";

export function threadSummary(row: ChatThreadRow): ThreadSummary {
  return {
    id: row.id,
    title: row.title,
    contextKind: row.contextKind ?? null,
    contextId: row.contextId ?? null,
    lastMessageAt: row.lastMessageAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createThread(input: { title: string; contextKind: ChatContextKind | null; contextId: string | null }): Promise<ChatThreadRow> {
  const [row] = await getDb()
    .insert(chatThreads)
    .values({ title: input.title, contextKind: input.contextKind, contextId: input.contextId })
    .returning();
  return row;
}

export async function getThread(id: string): Promise<ChatThreadRow | null> {
  const [row] = await getDb().select().from(chatThreads).where(eq(chatThreads.id, id));
  return row ?? null;
}

/** Newest activity first; by context when one is given (an entry's threads). */
export async function listThreads(opts: { contextKind?: ChatContextKind; contextId?: string; limit?: number } = {}): Promise<ThreadSummary[]> {
  const where =
    opts.contextKind && opts.contextId
      ? and(eq(chatThreads.contextKind, opts.contextKind), eq(chatThreads.contextId, opts.contextId))
      : undefined;
  const rows = await getDb()
    .select()
    .from(chatThreads)
    .where(where)
    .orderBy(desc(chatThreads.lastMessageAt))
    .limit(opts.limit ?? 100);
  return rows.map(threadSummary);
}

export async function renameThread(id: string, title: string): Promise<boolean> {
  const rows = await getDb()
    .update(chatThreads)
    .set({ title, updatedAt: new Date() })
    .where(eq(chatThreads.id, id))
    .returning({ id: chatThreads.id });
  return rows.length > 0;
}

/** Deletes the thread and (by cascade) its messages. */
export async function deleteThread(id: string): Promise<boolean> {
  const rows = await getDb().delete(chatThreads).where(eq(chatThreads.id, id)).returning({ id: chatThreads.id });
  return rows.length > 0;
}

export async function loadMessages(threadId: string): Promise<(StoredMessage & { createdAt: Date })[]> {
  const rows = await getDb()
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.threadId, threadId))
    .orderBy(asc(chatMessages.createdAt));
  return rows.map((r) => ({ id: r.id, role: r.role, content: r.content, createdAt: r.createdAt }));
}

// Rows of one request are written milliseconds apart and replayed by created_at; stamping them
// here, strictly increasing within the process, keeps their order even on a clock tie.
let lastStamp = 0;
function nextStamp(): Date {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp);
}

export async function appendMessage(threadId: string, role: ChatRole, content: ChatContentBlock[]): Promise<string> {
  const at = nextStamp();
  const db = getDb();
  const [row] = await db.insert(chatMessages).values({ threadId, role, content, createdAt: at }).returning({ id: chatMessages.id });
  await db
    .update(chatThreads)
    .set({ lastMessageAt: sql`greatest(${chatThreads.lastMessageAt}, ${at.toISOString()}::timestamptz)`, updatedAt: at })
    .where(eq(chatThreads.id, threadId));
  return row.id;
}

/** A journal entry as the tutor's context block reads it; null when the entry is gone. */
export async function loadEntryContext(entryId: string): Promise<EntryContext | null> {
  const page = await getEntryPage(entryId);
  if (!page) return null;
  const { entry, corrections, notes } = page;
  return {
    id: entry.id,
    date: entry.entryDate,
    status: entry.status,
    medium: entry.medium,
    intent: entry.intent,
    text: entry.originalText,
    revisedText: entry.revisedText,
    overall: entry.overall,
    naturalText: entry.naturalText,
    naturalReading: entry.naturalReading,
    gloss: entry.gloss,
    corrections: corrections.map((c) => ({
      quote: c.quote,
      start: c.start,
      end: c.end,
      fix: c.fix,
      severity: c.severity,
      category: c.category,
      explanation: c.explanation,
      outcome: c.outcome,
      attempt: c.attempt,
    })),
    notes: notes.map((n) => ({ kind: n.kind, author: n.author, quote: n.quote, body: n.body, resolved: n.resolvedAt !== null })),
  };
}


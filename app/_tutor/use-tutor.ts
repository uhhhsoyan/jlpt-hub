"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NdjsonDecoder } from "@/lib/chat-core";
import { applyStreamEvent, LIVE_PREFIX, setToolState, type ViewItem } from "@/lib/chat-view";
import type { ChatSelection, ChatStreamEvent, ThreadSummary } from "@/lib/types";
import { deleteThreadAction, loadThreadAction, renameThreadAction, undoToolCallAction } from "../chat/actions";
import type { TutorContext } from "./types";

interface UseTutorOptions {
  context?: TutorContext;
  threads: ThreadSummary[];
  activeThreadId?: string | null;
  initialItems?: ViewItem[];
  onActiveThreadChange?: (threadId: string | null) => void;
  onThreadsChange?: (threads: ThreadSummary[]) => void;
}

/**
 * The tutor's client state: the thread list, the active thread's rendered items, and the
 * streaming calls to /api/chat and /api/chat/approve (NDJSON, read with a stream reader).
 */
export function useTutor({ context, threads: initialThreads, activeThreadId, initialItems, onActiveThreadChange, onThreadsChange }: UseTutorOptions) {
  const [threads, setThreads] = useState(initialThreads);
  const [threadId, setThreadId] = useState<string | null>(activeThreadId ?? null);
  const [items, setItems] = useState<ViewItem[]>(initialItems ?? []);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const threadRef = useRef(threadId);
  const loadedRef = useRef<string | null>(initialItems ? (activeThreadId ?? null) : null);
  const onChangeRef = useRef(onActiveThreadChange);

  const onThreadsRef = useRef(onThreadsChange);
  useEffect(() => {
    onChangeRef.current = onActiveThreadChange;
    onThreadsRef.current = onThreadsChange;
  }, [onActiveThreadChange, onThreadsChange]);

  // Report list changes made here (not the first render: the parent gave us that list).
  const firstThreads = useRef(true);
  useEffect(() => {
    if (firstThreads.current) {
      firstThreads.current = false;
      return;
    }
    onThreadsRef.current?.(threads);
  }, [threads]);

  // The parent's list wins when it changes (a server refresh); threads made here are kept.
  const [parentThreads, setParentThreads] = useState(initialThreads);
  if (parentThreads !== initialThreads) {
    setParentThreads(initialThreads);
    setThreads((mine) => [...initialThreads, ...mine.filter((t) => !initialThreads.some((p) => p.id === t.id))]);
  }

  const open = useCallback(async (id: string | null) => {
    abortRef.current?.abort();
    threadRef.current = id;
    setThreadId(id);
    setError(null);
    setBusy(false);
    if (!id) {
      loadedRef.current = null;
      setItems([]);
      return;
    }
    if (loadedRef.current === id) return;
    setLoading(true);
    setItems([]);
    try {
      const found = await loadThreadAction(id);
      if (threadRef.current !== id) return;
      if (!found) {
        setError("That thread is gone.");
        setThreads((ts) => ts.filter((t) => t.id !== id));
        return;
      }
      loadedRef.current = id;
      setItems(found.items);
    } catch (e) {
      if (threadRef.current === id) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (threadRef.current === id) setLoading(false);
    }
  }, []);

  // Controlled from outside (the /chat list): follow the prop when it names another thread.
  useEffect(() => {
    if (activeThreadId === undefined || activeThreadId === threadRef.current) return;
    void open(activeThreadId);
  }, [activeThreadId, open]);

  // First mount with an active thread and no items from the server: load it.
  useEffect(() => {
    if (threadRef.current && loadedRef.current !== threadRef.current) void open(threadRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const switchThread = useCallback(
    (id: string | null) => {
      void open(id);
      onChangeRef.current?.(id);
    },
    [open],
  );

  const handleEvent = useCallback((event: ChatStreamEvent) => {
    if (event.t === "thread") {
      threadRef.current = event.threadId;
      loadedRef.current = event.threadId;
      setThreadId(event.threadId);
      const now = new Date().toISOString();
      setThreads((ts) => [
        {
          id: event.threadId,
          title: event.title,
          contextKind: context?.kind ?? null,
          contextId: context?.id ?? null,
          lastMessageAt: now,
          createdAt: now,
        },
        ...ts.filter((t) => t.id !== event.threadId),
      ]);
      onChangeRef.current?.(event.threadId);
      return;
    }
    if (event.t === "error") {
      setError(event.message);
      return;
    }
    if (event.t === "done") {
      setThreads((ts) => {
        const at = ts.findIndex((t) => t.id === event.threadId);
        if (at === -1) return ts;
        const bumped = { ...ts[at], lastMessageAt: new Date().toISOString() };
        return [bumped, ...ts.slice(0, at), ...ts.slice(at + 1)];
      });
    }
    setItems((current) => applyStreamEvent(current, event));
  }, [context?.id, context?.kind]);

  const stream = useCallback(
    async (url: string, body: unknown) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          const detail = await res.json().catch(() => null);
          const message = (detail as { error?: string } | null)?.error ?? (res.status === 401 ? "Signed out. Reload and sign in again." : `The tutor answered ${res.status}.`);
          setError(message);
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const ndjson = new NdjsonDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const ev of ndjson.push(decoder.decode(value, { stream: true }))) handleEvent(ev);
        }
        for (const ev of ndjson.push(decoder.decode())) handleEvent(ev);
        for (const ev of ndjson.flush()) handleEvent(ev);
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (abortRef.current === ctrl) {
          abortRef.current = null;
          setBusy(false);
        }
      }
    },
    [handleEvent],
  );

  const send = useCallback(
    async (message: string, selection: ChatSelection | null, about: string | null = null) => {
      const text = message.trim();
      if (!text || busy) return;
      setItems((current) => [...current, { kind: "user", id: `${LIVE_PREFIX}u${current.length}`, text, selection }]);
      await stream("/api/chat", {
        threadId: threadRef.current,
        message: text,
        context: threadRef.current || !context ? undefined : { kind: context.kind, id: context.id },
        selection: selection ?? undefined,
        about: about ?? undefined,
      });
    },
    [busy, context, stream],
  );

  const answerApproval = useCallback(
    async (toolUseId: string, approve: boolean) => {
      if (!threadRef.current || busy) return;
      setItems((current) => setToolState(current, toolUseId, approve ? "running" : "skipped"));
      await stream("/api/chat/approve", { threadId: threadRef.current, toolUseId, approve });
    },
    [busy, stream],
  );

  const undo = useCallback(async (toolUseId: string) => {
    const id = threadRef.current;
    if (!id) return;
    const res = await undoToolCallAction(id, toolUseId);
    if (res.ok) setItems((current) => setToolState(current, toolUseId, "undone", `Undone: ${res.summary}`));
    else setError(res.error);
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const rename = useCallback(async (title: string) => {
    const id = threadRef.current;
    if (!id) return;
    const res = await renameThreadAction(id, title);
    if (res.ok) setThreads((ts) => ts.map((t) => (t.id === id ? { ...t, title: title.trim() } : t)));
    else setError(res.error);
  }, []);

  const remove = useCallback(async () => {
    const id = threadRef.current;
    if (!id) return;
    const res = await deleteThreadAction(id);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setThreads((ts) => ts.filter((t) => t.id !== id));
    switchThread(null);
  }, [switchThread]);

  return {
    threads,
    threadId,
    thread: threads.find((t) => t.id === threadId) ?? null,
    items,
    busy,
    loading,
    error,
    dismissError: () => setError(null),
    send,
    answerApproval,
    undo,
    stop,
    switchThread,
    rename,
    remove,
  };
}

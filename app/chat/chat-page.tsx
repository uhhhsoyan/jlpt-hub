"use client";

import { useCallback, useState } from "react";
import type { ViewItem } from "@/lib/chat-view";
import type { ThreadSummary } from "@/lib/types";
import { TutorPanel } from "../_tutor/tutor-panel";

interface ChatPageProps {
  threads: ThreadSummary[];
  activeThreadId: string | null;
  initialItems?: ViewItem[];
  dbError: string | null;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "昨日";
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/**
 * Desktop: the thread list on the left (280px, paper-2) and the conversation. Phone: the
 * list first; opening a thread (or a new one) slides the conversation in over it.
 */
export function ChatPage({ threads: serverThreads, activeThreadId, initialItems, dbError }: ChatPageProps) {
  const [threads, setThreads] = useState(serverThreads);
  const [activeId, setActiveId] = useState<string | null>(activeThreadId);
  const [phoneView, setPhoneView] = useState<"list" | "thread">(activeThreadId ? "thread" : "list");

  // The URL names the open thread, so a reload or a shared link comes back to it.
  const follow = useCallback((id: string | null) => {
    setActiveId(id);
    const url = id ? `/chat?t=${id}` : "/chat";
    window.history.replaceState(null, "", url);
  }, []);

  function openThread(id: string | null) {
    follow(id);
    setPhoneView("thread");
  }

  return (
    <div className="j-paper relative flex h-[calc(100dvh-var(--app-topbar-h))] overflow-hidden">
      <aside
        aria-label="Tutor threads"
        className={`absolute inset-0 flex flex-col bg-paper-2 md:static md:w-[280px] md:shrink-0 md:border-r md:border-ink/12 ${phoneView === "thread" ? "max-md:invisible" : ""}`}
      >
        <div className="flex items-center justify-between px-4 pt-5 pb-3">
          <h1 className="j-mincho text-[20px] tracking-[0.06em] text-ink">先生</h1>
          <button
            type="button"
            onClick={() => openThread(null)}
            className="flex h-9 items-center gap-1.5 rounded-full border border-ink/20 px-3 text-[13px] text-ink hover:bg-paper-3 focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            New thread
          </button>
        </div>
        {dbError && <p className="px-4 pb-2 text-[13px] text-shu">Could not load threads: {dbError}</p>}
        <ul className="flex-1 overflow-y-auto px-2 pb-4">
          {threads.length === 0 && !dbError && (
            <li className="j-mincho px-3 py-6 text-[13px] leading-relaxed text-ink-soft">まだ何もありません。Start a thread and ask anything.</li>
          )}
          {threads.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => openThread(t.id)}
                aria-current={t.id === activeId ? "page" : undefined}
                className={`flex w-full flex-col gap-0.5 rounded-lg px-3 py-2.5 text-left hover:bg-paper-3 focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none ${
                  t.id === activeId ? "bg-paper-3" : ""
                }`}
              >
                <span lang="ja" className="truncate text-[14px] text-ink">
                  {t.title}
                </span>
                <span className="flex items-center gap-1.5 text-[11px] text-ink-soft">
                  {t.contextKind === "journal_entry" && <span className="j-mincho rounded bg-ink/8 px-1 text-ink">日記</span>}
                  {dayLabel(t.lastMessageAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <div
        className={`absolute inset-0 min-w-0 bg-paper motion-safe:transition-transform motion-safe:duration-200 md:static md:flex-1 md:translate-x-0 ${
          phoneView === "thread" ? "translate-x-0" : "max-md:invisible max-md:translate-x-full"
        }`}
      >
        <div className="mx-auto h-full max-w-3xl">
          <TutorPanel
            variant="page"
            threads={serverThreads}
            activeThreadId={activeId}
            initialItems={initialItems}
            onActiveThreadChange={follow}
            onThreadsChange={setThreads}
            onBack={() => setPhoneView("list")}
            showSwitcher={false}
          />
        </div>
      </div>
    </div>
  );
}

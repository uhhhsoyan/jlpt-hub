import type { Metadata } from "next";
import { requireSession } from "@/lib/auth";
import { getThread, listThreads, loadMessages, threadSummary } from "@/lib/chat";
import { isUuid } from "@/lib/chat-core";
import { toViewItems, type ViewItem } from "@/lib/chat-view";
import { errChain, firstLine } from "@/app/workshop/db-error";
import type { ThreadSummary } from "@/lib/types";
import { ChatPage } from "./chat-page";

// Reads the DB on every request; never prerendered.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Tutor · JLPT Hub" };

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * /chat: every tutor thread, and new context-free ones (the study chat that used to happen in
 * the desktop app). `?t=<thread id>` opens a thread; an entry's thread opens with its entry
 * still attached.
 */
export default async function ChatRoute({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireSession("/chat");
  const params = await searchParams;
  const wanted = typeof params.t === "string" && isUuid(params.t) ? params.t : null;

  let threads: ThreadSummary[] = [];
  let active: { id: string; items: ViewItem[] } | null = null;
  let dbError: string | null = null;
  try {
    threads = await listThreads({ limit: 200 });
    if (wanted) {
      const thread = await getThread(wanted);
      if (thread) {
        active = { id: thread.id, items: toViewItems(await loadMessages(thread.id)) };
        if (!threads.some((t) => t.id === thread.id)) threads = [threadSummary(thread), ...threads];
      }
    }
  } catch (e) {
    dbError = firstLine(errChain(e));
  }

  return <ChatPage threads={threads} activeThreadId={active?.id ?? null} initialItems={active?.items} dbError={dbError} />;
}

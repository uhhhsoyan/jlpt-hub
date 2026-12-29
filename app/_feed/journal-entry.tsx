import Link from "next/link";
import type { FeedJournalEntry } from "@/lib/study-feed";
import type { JournalStatus } from "@/lib/types";

const STATUS_NOTE: Partial<Record<JournalStatus, string>> = {
  hints: "hints waiting",
  revealed: "revealed",
  closed: "closed",
};

/** One journal entry on the home feed: its first line and counts, linking to the entry. */
export function JournalEntry({ entry }: { entry: FeedJournalEntry }) {
  const counts =
    entry.corrections === 0
      ? "no corrections"
      : `${entry.corrections} correction${entry.corrections === 1 ? "" : "s"}${entry.status === "hints" ? "" : ` · ${entry.selfFixed} self-fixed`}`;
  return (
    <Link
      href={`/journal/${entry.id}`}
      className="flex flex-col gap-1 rounded-xl border border-neutral-200 border-l-4 border-l-emerald-500 bg-white px-3 py-2.5 transition hover:bg-neutral-50 dark:border-neutral-800 dark:border-l-emerald-400 dark:bg-neutral-900 dark:hover:bg-neutral-800/60"
    >
      <p lang="ja" className="truncate text-[15px] leading-snug text-neutral-800 dark:text-neutral-100">
        {entry.firstLine || "(empty entry)"}
      </p>
      <p className="text-[11px] text-neutral-400">
        Journal{entry.medium === "handwritten" && " · handwritten"} · {counts} · {STATUS_NOTE[entry.status] ?? entry.status}
        {entry.time && ` · ${entry.time}`}
      </p>
    </Link>
  );
}

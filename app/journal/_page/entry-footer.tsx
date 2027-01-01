"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { JournalStatus } from "@/lib/types";
import { closeJournalEntry } from "../actions";
import { PAPER_PRIMARY, PaperError } from "../ui";
import { DeleteEntry } from "./delete-entry";

/** The foot of a read page: close (once every note is settled), the closed date, and delete. */
export function EntryFooter({ id, status, closedAt }: { id: string; status: JournalStatus; closedAt: string | null }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onClose() {
    setError(null);
    startTransition(async () => {
      const r = await closeJournalEntry(id);
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  return (
    <footer className="mt-10 flex flex-col gap-4 border-t border-ink/12 pt-5">
      {status === "revealed" && (
        <div className="flex flex-col items-start gap-1.5">
          <button type="button" onClick={onClose} disabled={pending} title="Close entry" className={PAPER_PRIMARY}>
            <span lang="ja">{pending ? "閉じています…" : "この日記を閉じる"}</span>
            <span className="sr-only"> (close entry)</span>
          </button>
          <p className="text-[12px] text-ink-soft">Mark anything the tutor got wrong as 間違いじゃない first; closing is final.</p>
        </div>
      )}
      {status === "closed" && closedAt && (
        <p className="j-mincho text-[13px] text-ink-soft">
          <span lang="ja">閉じた日</span> · closed {closedAt}
        </p>
      )}
      {error && (
        <PaperError>
          <p>{error}</p>
        </PaperError>
      )}
      <DeleteEntry id={id} />
    </footer>
  );
}

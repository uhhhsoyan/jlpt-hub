"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteJournalEntry } from "../actions";
import { PAPER_LINK, PAPER_QUIET, PaperError } from "../ui";

/** Delete with an in-page confirm on the paper (no browser dialog): entry, notes, corrections and photos. */
export function DeleteEntry({ id }: { id: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onDelete() {
    setError(null);
    startTransition(async () => {
      const r = await deleteJournalEntry(id);
      if (r.ok) {
        router.push("/journal");
        router.refresh();
      } else setError(r.error);
    });
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={`${PAPER_LINK} hover:text-shu`}>
        <span lang="ja">削除</span> · Delete entry
      </button>
    );
  }
  return (
    <div role="group" aria-label="Delete this entry" className="j-fade flex flex-col gap-2 border-l-2 border-shu-mark py-1 pl-3">
      <p className="text-[13px] text-ink">Delete this page, its notes and its photos? This can&apos;t be undone.</p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onDelete}
          disabled={pending}
          className="inline-flex h-10 items-center rounded-full bg-shu px-4 text-[13px] font-medium text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {pending ? "Deleting…" : "Delete"}
        </button>
        <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={PAPER_QUIET}>
          Cancel
        </button>
      </div>
      {error && (
        <PaperError>
          <p>{error}</p>
        </PaperError>
      )}
    </div>
  );
}

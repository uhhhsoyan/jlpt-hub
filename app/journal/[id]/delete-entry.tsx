"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteJournalEntry } from "../actions";
import { ErrorBox } from "../ui";

/** Delete with an in-page confirm step (no browser dialog): entry, corrections and photos. */
export function DeleteEntry({ id }: { id: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onDelete() {
    setError(null);
    startTransition(async () => {
      const r = await deleteJournalEntry(id);
      if (r.ok) router.push("/journal");
      else setError(r.error);
    });
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className="self-start text-xs text-neutral-400 transition hover:text-red-600">
        Delete entry
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50/60 p-3 text-sm dark:border-red-900/60 dark:bg-red-950/30">
      <p className="text-red-800 dark:text-red-200">Delete this entry and all its corrections? This can&apos;t be undone.</p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={onDelete}
          disabled={pending}
          className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-red-500 disabled:opacity-40"
        >
          {pending ? "Deleting…" : "Delete"}
        </button>
        <button type="button" onClick={() => setConfirming(false)} disabled={pending} className="px-3 py-2 text-sm text-neutral-600 dark:text-neutral-300">
          Cancel
        </button>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { retryJournalTranscription } from "../actions";
import { ErrorBox, PRIMARY_BUTTON } from "../ui";
import { EntryPhotos } from "./entry-photos";

/**
 * A handwritten entry whose photos are stored but not read yet: the transcription failed or
 * was interrupted. One button runs it again.
 */
export function HandwrittenDraft({ id, imagePaths, intent }: { id: string; imagePaths: string[]; intent: string | null }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [pending, startTransition] = useTransition();
  const busy = pending || reading;

  function onTranscribe() {
    setError(null);
    setReading(true);
    startTransition(async () => {
      const r = await retryJournalTranscription(id);
      setReading(false);
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-neutral-600 dark:text-neutral-300">Your photos are saved, but they haven&apos;t been read yet.</p>
      <EntryPhotos paths={imagePaths} variant="panel" />
      {intent && <p className="text-xs text-neutral-500 dark:text-neutral-400">Meant: {intent}</p>}
      <div>
        <button type="button" onClick={onTranscribe} disabled={busy || imagePaths.length === 0} className={PRIMARY_BUTTON}>
          {busy ? "Reading your page…" : "Transcribe"}
        </button>
      </div>
      {busy && <p role="status" className="text-xs text-neutral-500 dark:text-neutral-400">Reading the page usually takes under a minute.</p>}
      {error && (
        <ErrorBox>
          <p>{error}</p>
          <button type="button" onClick={onTranscribe} disabled={busy} className="self-start font-semibold underline">
            Try again
          </button>
        </ErrorBox>
      )}
    </div>
  );
}

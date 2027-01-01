"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { retryJournalTranscription } from "../actions";
import { PAPER_PRIMARY, PaperError } from "../ui";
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
    <div className="flex flex-col gap-4 pt-4">
      <p className="text-sm text-ink-soft">Your photos are saved, but they haven&apos;t been read yet.</p>
      <EntryPhotos paths={imagePaths} variant="panel" />
      {intent && <p className="text-xs text-ink-soft">Meant: {intent}</p>}
      <div>
        <button type="button" onClick={onTranscribe} disabled={busy || imagePaths.length === 0} className={PAPER_PRIMARY}>
          {busy ? "Reading your page…" : "Transcribe"}
        </button>
      </div>
      {busy && <p role="status" className="text-xs text-ink-soft">Reading the page usually takes under a minute.</p>}
      {error && (
        <PaperError>
          <p>{error}</p>
          <button type="button" onClick={onTranscribe} disabled={busy} className="self-start font-semibold underline">
            Try again
          </button>
        </PaperError>
      )}
    </div>
  );
}

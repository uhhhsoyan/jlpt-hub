"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { discardUploads } from "@/app/_upload/actions";
import { uploadPages } from "@/app/_upload/upload-image";
import { MAX_UPLOAD_PAGES } from "@/lib/upload-paths";
import { retryJournalTranscription, transcribeJournalPhotos } from "./actions";
import { Conventions, ErrorBox, PRIMARY_BUTTON, TEXT_INPUT } from "./ui";

const MAX_PAGES = MAX_UPLOAD_PAGES.journal;

type Stage = { kind: "uploading"; index: number; total: number } | { kind: "reading" } | null;

/**
 * Photos of a handwritten page. "Transcribe" downscales and uploads them from the browser
 * (app/_upload/upload-image.ts) under `journal/<id>/`, where `<id>` becomes the entry id,
 * then creates the entry and runs the transcription. A failed transcription keeps the entry
 * as a draft with its photos, and the retry runs against it.
 */
export function PhotoComposeForm({ blobEnabled }: { blobEnabled: boolean }) {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [intent, setIntent] = useState("");
  const [stage, setStage] = useState<Stage>(null);
  const [error, setError] = useState<{ message: string; entryId: string | null } | null>(null);
  const [pending, startTransition] = useTransition();
  const busy = pending || stage !== null;
  const tooMany = files.length > MAX_PAGES;

  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  function onFilesChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    setFiles(picked);
    setPreviews(picked.map((f) => URL.createObjectURL(f)));
    setError(null);
  }

  function onTranscribe() {
    if (files.length === 0 || tooMany) return;
    setError(null);
    startTransition(async () => {
      const id = crypto.randomUUID();
      const uploaded: string[] = [];
      try {
        await uploadPages(files, `journal/${id}`, { blobEnabled, onFile: (index, total) => setStage({ kind: "uploading", index, total }) }, uploaded);
      } catch (err) {
        setStage(null);
        if (uploaded.length > 0) await discardUploads(uploaded).catch(() => {});
        setError({ message: err instanceof Error ? err.message : "Uploading the photos failed. Try again.", entryId: null });
        return;
      }
      setStage({ kind: "reading" });
      const r = await transcribeJournalPhotos({ imagePaths: uploaded, intent });
      setStage(null);
      if (r.ok) {
        router.push(`/journal/${r.id}`);
        return;
      }
      setError({ message: r.error, entryId: r.id });
    });
  }

  function onRetry(entryId: string) {
    setError(null);
    startTransition(async () => {
      setStage({ kind: "reading" });
      const r = await retryJournalTranscription(entryId);
      setStage(null);
      if (r.ok) router.push(`/journal/${entryId}`);
      else setError({ message: r.error, entryId });
    });
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label htmlFor="journal-photos" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          Photos of your page <span className="font-normal text-neutral-400">(up to {MAX_PAGES}, in page order)</span>
        </label>
        <input
          id="journal-photos"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          onChange={onFilesChange}
          disabled={busy || error?.entryId != null}
          className="w-full rounded-xl border border-dashed border-neutral-300 bg-white p-2.5 text-sm text-neutral-500 outline-none file:mr-3 file:rounded-lg file:border-0 file:bg-neutral-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400 dark:file:bg-neutral-800 dark:file:text-neutral-200"
        />
        {previews.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {previews.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element -- local blob preview, not an optimizable remote asset
              <img
                key={src}
                src={src}
                alt={`Page ${i + 1} preview`}
                className="h-24 w-20 rounded-lg border border-neutral-200 object-cover dark:border-neutral-800"
              />
            ))}
          </div>
        )}
        {tooMany && <p className="text-xs text-red-600 dark:text-red-400">Pick at most {MAX_PAGES} photos.</p>}
        <Conventions />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="journal-photo-intent" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          What you meant <span className="font-normal text-neutral-400">(optional, one line of English)</span>
        </label>
        <input
          id="journal-photo-intent"
          type="text"
          value={intent}
          onChange={(e) => setIntent(e.target.value)}
          placeholder="It rained yesterday, so I stayed in and read."
          className={TEXT_INPUT}
          disabled={busy || error?.entryId != null}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onTranscribe} disabled={busy || files.length === 0 || tooMany || error?.entryId != null} className={PRIMARY_BUTTON}>
          {stage?.kind === "uploading" ? "Uploading…" : stage?.kind === "reading" ? "Reading your page…" : "Transcribe"}
        </button>
      </div>
      {stage?.kind === "uploading" && (
        <p role="status" className="text-xs text-neutral-500 dark:text-neutral-400">
          Uploading {stage.index + 1} of {stage.total}…
        </p>
      )}
      {stage?.kind === "reading" && (
        <p role="status" className="text-xs text-neutral-500 dark:text-neutral-400">
          Your photos are saved. Reading the page usually takes under a minute.
        </p>
      )}

      {error && (
        <ErrorBox>
          <p>{error.message}</p>
          {error.entryId && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => onRetry(error.entryId as string)} disabled={busy} className="font-semibold underline">
                Try again
              </button>
              <Link href={`/journal/${error.entryId}`} className="text-red-600 underline dark:text-red-300">
                Your photos are saved — open the entry
              </Link>
            </div>
          )}
        </ErrorBox>
      )}
    </section>
  );
}

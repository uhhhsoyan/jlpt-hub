"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { discardUploads } from "@/app/_upload/actions";
import { uploadPages } from "@/app/_upload/upload-image";
import { MAX_UPLOAD_PAGES } from "@/lib/upload-paths";
import { createSession } from "./actions";

/** Active catalog entries for the source picker (see /sources); plain data so it crosses the client boundary. */
export interface SourceOption {
  slug: string;
  name: string;
  nameJa: string | null;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

const MAX_PAGES = MAX_UPLOAD_PAGES.practice;

type Stage = { kind: "uploading"; index: number; total: number } | { kind: "reading" } | null;

/**
 * Photos are downscaled and uploaded from the browser first (app/_upload/upload-image.ts),
 * then createSession gets their URLs: a server action can't take phone photos (1 MB cap).
 */
export function NewSessionForm({ sources, blobEnabled }: { sources: SourceOption[]; blobEnabled: boolean }) {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>(null);
  const [pending, startTransition] = useTransition();
  const busy = pending || stage !== null;

  function onFilesChange(e: React.ChangeEvent<HTMLInputElement>) {
    previews.forEach((url) => URL.revokeObjectURL(url));
    const picked = Array.from(e.target.files ?? []);
    setFiles(picked);
    setPreviews(picked.map((f) => URL.createObjectURL(f)));
    setError(picked.length > MAX_PAGES ? `Add at most ${MAX_PAGES} photos.` : null);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (files.length === 0) return setError("Add at least one photo.");
    if (files.length > MAX_PAGES) return setError(`Add at most ${MAX_PAGES} photos.`);
    const form = new FormData(e.currentTarget);
    const fields = {
      label: String(form.get("label") ?? ""),
      sourceSlug: String(form.get("sourceSlug") ?? ""),
      sourceName: String(form.get("sourceName") ?? ""),
      takenAt: String(form.get("takenAt") ?? ""),
    };
    startTransition(async () => {
      // A fresh id per attempt: it names the upload folder and becomes the session id.
      const sessionId = crypto.randomUUID();
      const uploaded: string[] = [];
      try {
        await uploadPages(files, `practice/${sessionId}`, {
          blobEnabled,
          onFile: (index, total) => setStage({ kind: "uploading", index, total }),
        }, uploaded);
      } catch (err) {
        setStage(null);
        if (uploaded.length > 0) await discardUploads(uploaded).catch(() => {});
        setError(err instanceof Error ? err.message : "Uploading the photos failed. Try again.");
        return;
      }
      setStage({ kind: "reading" });
      // On failure the action deletes these uploads itself.
      const result = await createSession({ ...fields, imagePaths: uploaded });
      setStage(null);
      if (result.ok) {
        previews.forEach((url) => URL.revokeObjectURL(url));
        router.push(`/practice/${result.sessionId}`);
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">New session</h2>

      <div className="flex flex-col gap-2">
        <label htmlFor="label" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          Label
        </label>
        <input
          id="label"
          name="label"
          required
          placeholder="e.g. 500問 Week 2 Day 3"
          className="w-full rounded-xl border border-neutral-300 bg-white p-2.5 text-[15px] outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:ring-indigo-900"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-2">
          <label htmlFor="sourceSlug" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
            Source
          </label>
          <select
            id="sourceSlug"
            name="sourceSlug"
            defaultValue=""
            className="w-full rounded-xl border border-neutral-300 bg-white p-2.5 text-[15px] outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:ring-indigo-900"
          >
            <option value="">Other / none</option>
            {sources.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
                {s.nameJa ? ` · ${s.nameJa}` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="sourceName" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
            Detail <span className="text-neutral-400">(lesson / page)</span>
          </label>
          <input
            id="sourceName"
            name="sourceName"
            placeholder="W2D3, L14, p. 42"
            className="w-full rounded-xl border border-neutral-300 bg-white p-2.5 text-[15px] outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:ring-indigo-900"
          />
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="takenAt" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
            Date taken
          </label>
          <input
            id="takenAt"
            name="takenAt"
            type="date"
            defaultValue={todayIso()}
            className="w-full rounded-xl border border-neutral-300 bg-white p-2.5 text-[15px] outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:ring-indigo-900"
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="images" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          Photos of the completed page(s)
        </label>
        <input
          id="images"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={busy}
          onChange={onFilesChange}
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
                className="h-20 w-20 rounded-lg border border-neutral-200 object-cover dark:border-neutral-800"
              />
            ))}
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      )}

      <div>
        <button
          type="submit"
          disabled={busy || files.length === 0 || files.length > MAX_PAGES}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-40"
        >
          {stage?.kind === "uploading" ? "Uploading…" : stage?.kind === "reading" || pending ? "Reading photos…" : "Create session"}
        </button>
        {stage?.kind === "uploading" && (
          <p role="status" className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
            Uploading {stage.index + 1} of {stage.total}…
          </p>
        )}
      </div>
    </form>
  );
}

"use client";

import { useEffect, useState } from "react";

interface EntryPhotosProps {
  paths: string[];
  /**
   * `strip`: a row of small thumbnails (hints, revealed and closed views). `panel`: the pages
   * at full width (transcription review, a handwritten draft), on a phone above the text.
   */
  variant: "strip" | "panel";
}

/** The photos of a handwritten entry. Tapping one opens it full size; Escape or tapping outside closes it. */
export function EntryPhotos({ paths, variant }: EntryPhotosProps) {
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : Math.min(paths.length - 1, i + 1)));
      if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : Math.max(0, i - 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, paths.length]);

  if (paths.length === 0) return null;

  return (
    <>
      <ul className={variant === "strip" ? "flex flex-wrap gap-2" : "flex flex-col gap-3"}>
        {paths.map((src, i) => (
          <li key={src}>
            <button
              type="button"
              onClick={() => setOpen(i)}
              className={`block overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 transition hover:opacity-90 dark:border-neutral-800 dark:bg-neutral-900 ${
                variant === "strip" ? "size-16" : "w-full"
              }`}
              aria-label={`Open page ${i + 1} of ${paths.length} full size`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- stored upload (public Blob URL or local file), shown as is */}
              <img
                src={src}
                alt={`Page ${i + 1}`}
                loading="lazy"
                className={variant === "strip" ? "size-16 object-cover" : "max-h-[70vh] w-full object-contain"}
              />
            </button>
          </li>
        ))}
      </ul>

      {open !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Page ${open + 1} of ${paths.length}`}
          className="fixed inset-0 z-50 flex flex-col bg-black/90"
          onClick={() => setOpen(null)}
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-white" onClick={(e) => e.stopPropagation()}>
            <span>
              Page {open + 1} of {paths.length}
            </span>
            <span className="flex items-center gap-4">
              {paths.length > 1 && (
                <>
                  <button type="button" onClick={() => setOpen(Math.max(0, open - 1))} disabled={open === 0} className="font-semibold disabled:opacity-30">
                    ← Prev
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(Math.min(paths.length - 1, open + 1))}
                    disabled={open === paths.length - 1}
                    className="font-semibold disabled:opacity-30"
                  >
                    Next →
                  </button>
                </>
              )}
              <a href={paths[open]} target="_blank" rel="noreferrer" className="underline">
                Original
              </a>
              <button type="button" onClick={() => setOpen(null)} className="font-semibold" autoFocus>
                Close
              </button>
            </span>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- stored upload, shown full size */}
            <img src={paths[open]} alt={`Page ${open + 1}`} className="max-h-full max-w-full object-contain" onClick={(e) => e.stopPropagation()} />
          </div>
        </div>
      )}
    </>
  );
}

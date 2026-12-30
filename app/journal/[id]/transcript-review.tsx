"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { TranscriptFlag } from "@/lib/types";
import { confirmJournalTranscript, retryJournalTranscription } from "../actions";
import { CARD, ErrorBox, JA_TEXTAREA, PRIMARY_BUTTON, SECONDARY_BUTTON, TEXT_INPUT } from "../ui";
import { EntryPhotos } from "./entry-photos";

export interface TranscriptSegmentView {
  text: string;
  /** Indexes into `flags` of the uncertain flags covering this stretch. */
  flags: number[];
}

interface TranscriptReviewProps {
  id: string;
  imagePaths: string[];
  /** transcript_raw cut at each uncertain flag (transcriptSegments on the server). */
  segments: TranscriptSegmentView[];
  flags: TranscriptFlag[];
  /** His saved edits when a confirm failed earlier, else transcript_raw. */
  initialText: string;
  initialIntent: string;
  rawText: string;
}

/**
 * Transcription review (handwritten only): the photos beside the model's reading, uncertain
 * characters marked with their alternatives, circled words listed. He fixes misreadings only;
 * his own mistakes stay for the review. "Confirm transcription" runs the review.
 */
export function TranscriptReview({ id, imagePaths, segments, flags, initialText, initialIntent, rawText }: TranscriptReviewProps) {
  const router = useRouter();
  const [text, setText] = useState(initialText);
  const [intent, setIntent] = useState(initialIntent);
  const [selected, setSelected] = useState<number | null>(null);
  const [action, setAction] = useState<"confirm" | "retry" | null>(null);
  const [error, setError] = useState<{ message: string; retry: "confirm" | "retry" } | null>(null);
  const [pending, startTransition] = useTransition();
  const busy = pending || action !== null;
  const uncertain = flags.map((f, i) => ({ f, i })).filter(({ f }) => f.kind === "uncertain");
  const circled = flags.filter((f) => f.kind === "circled");
  const flag = selected === null ? null : flags[selected];

  function run(kind: "confirm" | "retry") {
    if (kind === "retry" && text !== rawText && !window.confirm("Read the photos again? Your edits to the text will be replaced.")) return;
    setError(null);
    setAction(kind);
    startTransition(async () => {
      if (kind === "confirm") {
        const r = await confirmJournalTranscript(id, { text, intent });
        setAction(null);
        if (r.ok) router.refresh();
        else setError({ message: r.error, retry: kind });
        return;
      }
      const r = await retryJournalTranscription(id);
      setAction(null);
      if (!r.ok) {
        setError({ message: r.error, retry: kind });
        return;
      }
      // The page's props refresh, but this form's text is state: start it from the new reading.
      setText(r.text);
      setSelected(null);
      router.refresh();
    });
  }

  function applyAlternative(quote: string, alt: string) {
    setText((t) => (t.includes(quote) ? t.replace(quote, () => alt) : t));
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-neutral-600 dark:text-neutral-300">
        Check the text against your page and fix anything Claude <em>misread</em>. Leave your own mistakes in: finding those is the next step.
      </p>

      <div className="grid gap-5 md:grid-cols-2 md:items-start">
        <section aria-label="Your page" className="flex flex-col gap-2 md:sticky md:top-4">
          <EntryPhotos paths={imagePaths} variant="panel" />
          <p className="text-xs text-neutral-400">Tap a page to open it full size.</p>
        </section>

        <div className="flex flex-col gap-4">
          <section className={`${CARD} flex flex-col gap-3`}>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">What Claude read</h2>
            <p lang="ja" className="whitespace-pre-wrap text-[17px] leading-[2.1] text-neutral-900 [overflow-wrap:anywhere] dark:text-neutral-50">
              {segments.map((seg, i) => {
                if (seg.flags.length === 0) return <span key={i}>{seg.text}</span>;
                const fi = seg.flags[0];
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSelected(selected === fi ? null : fi)}
                    aria-pressed={selected === fi}
                    aria-label={`Unsure: ${seg.text}. Show alternatives`}
                    className={`inline rounded-sm bg-amber-100 px-px underline decoration-amber-500 decoration-dotted decoration-2 underline-offset-[5px] dark:bg-amber-950/60 dark:decoration-amber-400 ${
                      selected === fi ? "outline-2 outline-offset-1 outline-indigo-500" : ""
                    }`}
                  >
                    {seg.text}
                  </button>
                );
              })}
            </p>
            {uncertain.length > 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {uncertain.length} unsure spot{uncertain.length === 1 ? "" : "s"} marked. Tap one for what else it could be.
              </p>
            ) : (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Nothing was marked as unsure.</p>
            )}
            {flag && flag.kind === "uncertain" && (
              <div className="flex flex-col gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/30">
                <p>
                  <span lang="ja" className="font-semibold">
                    「{flag.quote}」
                  </span>
                  {flag.note && <span className="text-neutral-600 dark:text-neutral-300"> {flag.note}</span>}
                </p>
                {flag.alternatives.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-neutral-500">Could be:</span>
                    {flag.alternatives.map((alt) => (
                      <button
                        key={alt}
                        type="button"
                        lang="ja"
                        onClick={() => applyAlternative(flag.quote, alt)}
                        disabled={busy || !text.includes(flag.quote)}
                        title={text.includes(flag.quote) ? `Put ${alt} in the text` : "Already changed in the text"}
                        className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[15px] hover:bg-amber-100 disabled:opacity-40 dark:border-amber-800 dark:bg-neutral-900 dark:hover:bg-amber-950"
                      >
                        {alt}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-neutral-500">No other reading suggested; check the photo.</p>
                )}
              </div>
            )}
          </section>

          {circled.length > 0 && (
            <section className={`${CARD} flex flex-col gap-2`}>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Circled words</h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">The kanji you couldn&apos;t recall. The review will show you each one.</p>
              <ul className="flex flex-wrap gap-2">
                {circled.map((f) => (
                  <li key={f.quote} lang="ja" className="rounded-full border border-neutral-300 px-3 py-0.5 text-[15px] dark:border-neutral-700">
                    {f.quote}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="flex flex-col gap-2">
            <label htmlFor="journal-transcript" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
              The text, as you wrote it
            </label>
            <textarea
              id="journal-transcript"
              lang="ja"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={8}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className={JA_TEXTAREA}
              disabled={busy}
            />
          </section>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="journal-transcript-intent" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
              What you meant <span className="font-normal text-neutral-400">(optional, one line of English)</span>
            </label>
            <input
              id="journal-transcript-intent"
              type="text"
              value={intent}
              onChange={(e) => setIntent(e.target.value)}
              className={TEXT_INPUT}
              disabled={busy}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => run("confirm")} disabled={busy || !text.trim()} className={PRIMARY_BUTTON}>
              {action === "confirm" ? "Reviewing…" : "Confirm transcription"}
            </button>
            <button type="button" onClick={() => run("retry")} disabled={busy} className={SECONDARY_BUTTON}>
              {action === "retry" ? "Reading again…" : "Retry transcription"}
            </button>
          </div>
          {action === "confirm" && (
            <p role="status" className="text-xs text-neutral-500 dark:text-neutral-400">
              Your text is saved. The review usually takes under a minute.
            </p>
          )}

          {error && (
            <ErrorBox>
              <p>{error.message}</p>
              <button type="button" onClick={() => run(error.retry)} disabled={busy} className="self-start font-semibold underline">
                Try again
              </button>
            </ErrorBox>
          )}
        </div>
      </div>
    </div>
  );
}

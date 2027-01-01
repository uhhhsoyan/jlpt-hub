"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { TranscriptFlag } from "@/lib/types";
import { confirmJournalTranscript, retryJournalTranscription } from "../actions";
import { PAPER_INPUT, PAPER_PANEL, PAPER_PRIMARY, PAPER_QUIET, PAPER_TEXTAREA, PaperError } from "../ui";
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
    <div className="flex flex-col gap-5 pt-4">
      <p className="text-sm text-ink-soft">
        Check the text against your page and fix anything Claude <em>misread</em>. Leave your own mistakes in: finding those is the next step.
      </p>

      <div className="grid gap-5 md:grid-cols-2 md:items-start">
        <section aria-label="Your page" className="flex flex-col gap-2 md:sticky md:top-4">
          <EntryPhotos paths={imagePaths} variant="panel" />
          <p className="text-xs text-ink-soft">Tap a page to open it full size.</p>
        </section>

        <div className="flex flex-col gap-4">
          <section className={`${PAPER_PANEL} flex flex-col gap-3`}>
            <h2 className="text-[11px] uppercase tracking-[.12em] text-ink-soft">What Claude read</h2>
            <p lang="ja" className="j-learner j-reading text-ink">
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
                    className={`j-mark j-mark-unnatural ${selected === fi ? "j-mark-selected" : ""}`}
                  >
                    {seg.text}
                  </button>
                );
              })}
            </p>
            {uncertain.length > 0 ? (
              <p className="text-xs text-ink-soft">
                {uncertain.length} unsure spot{uncertain.length === 1 ? "" : "s"} marked. Tap one for what else it could be.
              </p>
            ) : (
              <p className="text-xs text-ink-soft">Nothing was marked as unsure.</p>
            )}
            {flag && flag.kind === "uncertain" && (
              <div className="flex flex-col gap-2 border-l-2 border-shu-mark py-1 pl-3 text-sm">
                <p>
                  <span lang="ja" className="font-semibold">
                    「{flag.quote}」
                  </span>
                  {flag.note && <span className="text-ink-soft"> {flag.note}</span>}
                </p>
                {flag.alternatives.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-ink-soft">Could be:</span>
                    {flag.alternatives.map((alt) => (
                      <button
                        key={alt}
                        type="button"
                        lang="ja"
                        onClick={() => applyAlternative(flag.quote, alt)}
                        disabled={busy || !text.includes(flag.quote)}
                        title={text.includes(flag.quote) ? `Put ${alt} in the text` : "Already changed in the text"}
                        className="j-klee rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 text-[15px] text-ink hover:bg-paper-2 disabled:opacity-40"
                      >
                        {alt}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-ink-soft">No other reading suggested; check the photo.</p>
                )}
              </div>
            )}
          </section>

          {circled.length > 0 && (
            <section className={`${PAPER_PANEL} flex flex-col gap-2`}>
              <h2 className="text-[11px] uppercase tracking-[.12em] text-ink-soft">Circled words</h2>
              <p className="text-xs text-ink-soft">The kanji you couldn&apos;t recall. The review will show you each one.</p>
              <ul className="flex flex-wrap gap-2">
                {circled.map((f) => (
                  <li key={f.quote} lang="ja" className="j-klee rounded-full border border-ink/25 px-3 py-0.5 text-[15px] text-ink">
                    {f.quote}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="flex flex-col gap-2">
            <label htmlFor="journal-transcript" className="text-sm font-medium text-ink-soft">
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
              className={`j-klee ${PAPER_TEXTAREA}`}
              disabled={busy}
            />
          </section>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="journal-transcript-intent" className="text-sm font-medium text-ink-soft">
              What you meant <span className="font-normal normal-case tracking-normal text-ink-soft/80">(optional, one line of English)</span>
            </label>
            <input
              id="journal-transcript-intent"
              type="text"
              value={intent}
              onChange={(e) => setIntent(e.target.value)}
              className={`${PAPER_INPUT} h-10`}
              disabled={busy}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => run("confirm")} disabled={busy || !text.trim()} className={PAPER_PRIMARY}>
              {action === "confirm" ? "Reviewing…" : "Confirm transcription"}
            </button>
            <button type="button" onClick={() => run("retry")} disabled={busy} className={PAPER_QUIET}>
              {action === "retry" ? "Reading again…" : "Retry transcription"}
            </button>
          </div>
          {action === "confirm" && (
            <p role="status" className="text-xs text-ink-soft">
              Your text is saved. The review usually takes under a minute.
            </p>
          )}

          {error && (
            <PaperError>
              <p>{error.message}</p>
              <button type="button" onClick={() => run(error.retry)} disabled={busy} className="self-start font-semibold underline">
                Try again
              </button>
            </PaperError>
          )}
        </div>
      </div>
    </div>
  );
}

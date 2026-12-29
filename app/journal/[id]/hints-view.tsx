"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { JournalSeverity } from "@/lib/types";
import { checkJournalFixes, revealJournalEntry } from "../actions";
import { CARD, ErrorBox, JA_TEXTAREA, PRIMARY_BUTTON, SECONDARY_BUTTON, SEVERITY_DOT, SEVERITY_LABEL } from "../ui";
import { MarkedText, type MarkedSegment } from "./marked-text";

/** Exactly what the hints view is given: never a fix, a reading, an explanation or tags. */
export interface HintItem {
  id: string;
  quote: string;
  severity: JournalSeverity;
  categoryLabel: string;
  hint: string;
}

interface HintsViewProps {
  id: string;
  segments: MarkedSegment[];
  hints: HintItem[];
  /** The saved revision when a check failed earlier, else the original text. */
  revisionStart: string;
  intent: string | null;
  dropped: number;
}

/** Mistakes marked with their kind and a nudge; one round to fix them before the reveal. */
export function HintsView({ id, segments, hints, revisionStart, intent, dropped }: HintsViewProps) {
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(null);
  const [revision, setRevision] = useState(revisionStart);
  const [action, setAction] = useState<"check" | "reveal" | null>(null);
  const [error, setError] = useState<{ message: string; retry: "check" | "reveal" } | null>(null);
  const [pending, startTransition] = useTransition();
  const busy = pending || action !== null;
  const errors = hints.filter((h) => h.severity === "error").length;
  const unnatural = hints.length - errors;

  function run(kind: "check" | "reveal") {
    setError(null);
    setAction(kind);
    startTransition(async () => {
      const r = kind === "check" ? await checkJournalFixes(id, revision) : await revealJournalEntry(id);
      setAction(null);
      if (r.ok) router.refresh();
      else setError({ message: r.error, retry: kind });
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <section className={`${CARD} flex flex-col gap-3`}>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {hints.length === 0
            ? "No mistakes found."
            : `${errors} error${errors === 1 ? "" : "s"}${unnatural > 0 ? ` · ${unnatural} unnatural` : ""}. Tap a marked span for its hint.`}
        </p>
        <MarkedText segments={segments} selected={selected} onSelect={setSelected} />
        {intent && <p className="text-xs text-neutral-500 dark:text-neutral-400">Meant: {intent}</p>}
        {dropped > 0 && (
          <p className="text-xs text-neutral-400">
            {dropped} correction{dropped === 1 ? "" : "s"} from the review didn&apos;t line up with your text and {dropped === 1 ? "was" : "were"} left out.
          </p>
        )}
      </section>

      {hints.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Hints</h2>
          <ol className="flex flex-col gap-2">
            {hints.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => setSelected(h.id)}
                  aria-pressed={selected === h.id}
                  className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                    selected === h.id
                      ? "border-indigo-400 bg-indigo-50 dark:border-indigo-500 dark:bg-indigo-950/40"
                      : "border-neutral-200 bg-white hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:bg-neutral-800/60"
                  }`}
                >
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${SEVERITY_DOT[h.severity]}`} aria-hidden="true" />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                      {SEVERITY_LABEL[h.severity]} · {h.categoryLabel}
                      <span lang="ja" className="ml-2 font-normal normal-case tracking-normal text-neutral-400">
                        「{h.quote}」
                      </span>
                    </span>
                    <span className="text-sm leading-relaxed text-neutral-800 dark:text-neutral-100">{h.hint}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {hints.length > 0 ? (
        <section className="flex flex-col gap-2">
          <label htmlFor="journal-revision" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
            Fix what you can, then check. One round, then the answers.
          </label>
          <textarea
            id="journal-revision"
            lang="ja"
            value={revision}
            onChange={(e) => setRevision(e.target.value)}
            rows={8}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className={JA_TEXTAREA}
            disabled={busy}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => run("check")} disabled={busy || !revision.trim()} className={PRIMARY_BUTTON}>
              {action === "check" ? "Checking…" : "Check my fixes"}
            </button>
            <button type="button" onClick={() => run("reveal")} disabled={busy} className={SECONDARY_BUTTON}>
              {action === "reveal" ? "Revealing…" : "Just show me"}
            </button>
          </div>
          {action === "check" && <p className="text-xs text-neutral-500 dark:text-neutral-400">Your revision is saved. Checking usually takes under a minute.</p>}
        </section>
      ) : (
        <div>
          <button type="button" onClick={() => run("reveal")} disabled={busy} className={PRIMARY_BUTTON}>
            {action === "reveal" ? "Opening…" : "See the natural version"}
          </button>
        </div>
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
  );
}

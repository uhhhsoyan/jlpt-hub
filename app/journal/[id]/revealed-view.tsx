"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Furigana } from "@/app/furigana";
import type { CorrectionOutcome, JournalSeverity, RevisionNote } from "@/lib/types";
import { closeJournalEntry, queueJournalWord, setJournalCorrectionDismissed } from "../actions";
import { CARD, ErrorBox, OutcomeBadge, PRIMARY_BUTTON, SEVERITY_DOT, SEVERITY_LABEL } from "../ui";
import { MakeCard } from "./make-card";
import { MarkedText, type MarkedSegment } from "./marked-text";

export interface RevealedCorrection {
  id: string;
  position: number;
  quote: string;
  fix: string;
  fixReading: string | null;
  severity: JournalSeverity;
  categoryLabel: string;
  hint: string;
  explanation: string;
  tags: { text: string; linked: boolean }[];
  outcome: CorrectionOutcome;
  queueable: boolean;
}

export interface RevealedUsedWell {
  quote: string;
  note: string;
  tags: { text: string; linked: boolean }[];
}

interface RevealedViewProps {
  id: string;
  /** Closed entries: the same page with nothing to change. */
  readOnly: boolean;
  segments: MarkedSegment[];
  corrections: RevealedCorrection[];
  counts: { total: number; selfFixed: number; revealed: number; dismissed: number };
  dropped: number;
  intent: string | null;
  revisedText: string | null;
  revisionNotes: RevisionNote[];
  natural: { text: string; reading: string | null; gloss: string | null; notes: string | null } | null;
  usedWell: RevealedUsedWell[];
  /** Output cards already made from this entry: per correction id, and from the natural version. */
  cards?: { byCorrection: Record<string, number>; natural: number };
}

type QueueState = { kind: "pending" } | { kind: "done"; message: string } | { kind: "error"; message: string };

export function RevealedView(props: RevealedViewProps) {
  const { id, readOnly, segments, corrections, counts, dropped, intent, revisedText, revisionNotes, natural, usedWell, cards } = props;
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(null);
  const [furigana, setFurigana] = useState(true);
  const [queue, setQueue] = useState<Record<string, QueueState>>({});
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function select(cid: string) {
    setSelected(cid);
    document.getElementById(`correction-${cid}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function onDismiss(cid: string, dismissed: boolean) {
    setError(null);
    setBusyId(cid);
    startTransition(async () => {
      const r = await setJournalCorrectionDismissed(cid, dismissed);
      setBusyId(null);
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  function onQueue(cid: string) {
    setQueue((q) => ({ ...q, [cid]: { kind: "pending" } }));
    startTransition(async () => {
      const r = await queueJournalWord(cid);
      setQueue((q) => ({
        ...q,
        [cid]: r.ok ? { kind: "done", message: r.created ? `Queued ${r.text}` : `${r.text} was already queued (seen again)` } : { kind: "error", message: r.error },
      }));
    });
  }

  function onClose() {
    setError(null);
    setBusyId("close");
    startTransition(async () => {
      const r = await closeJournalEntry(id);
      setBusyId(null);
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <section className={`${CARD} flex flex-col gap-3`}>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {counts.total === 0 ? "No corrections." : `${counts.total} correction${counts.total === 1 ? "" : "s"} · ${counts.selfFixed} self-fixed`}
          {counts.dismissed > 0 && ` · ${counts.dismissed} dismissed`}
        </p>
        <MarkedText segments={segments} selected={selected} onSelect={select} />
        {intent && <p className="text-xs text-neutral-500 dark:text-neutral-400">Meant: {intent}</p>}
        {dropped > 0 && (
          <p className="text-xs text-neutral-400">
            {dropped} correction{dropped === 1 ? "" : "s"} from the review didn&apos;t line up with your text and {dropped === 1 ? "was" : "were"} left out.
          </p>
        )}
      </section>

      {corrections.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Corrections</h2>
          <ol className="flex flex-col gap-2">
            {corrections.map((c) => {
              const dismissed = c.outcome === "dismissed";
              const q = queue[c.id];
              return (
                <li
                  key={c.id}
                  id={`correction-${c.id}`}
                  className={`flex flex-col gap-2 rounded-xl border px-3 py-3 transition ${
                    selected === c.id ? "border-indigo-400 dark:border-indigo-500" : "border-neutral-200 dark:border-neutral-800"
                  } ${dismissed ? "bg-neutral-50 opacity-70 dark:bg-neutral-900/50" : "bg-white dark:bg-neutral-900"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                      <span className={`size-2 shrink-0 rounded-full ${SEVERITY_DOT[c.severity]}`} aria-hidden="true" />
                      {SEVERITY_LABEL[c.severity]} · {c.categoryLabel}
                    </span>
                    <OutcomeBadge outcome={c.outcome} />
                  </div>
                  <p lang="ja" className={`flex flex-wrap items-baseline gap-x-2 text-[17px] leading-relaxed ${dismissed ? "line-through decoration-neutral-400" : ""}`}>
                    <span className="text-neutral-500 line-through decoration-red-400/70">{c.quote}</span>
                    <span aria-hidden="true" className="text-neutral-400">→</span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">{c.fix || "(delete)"}</span>
                    {c.fixReading && c.fixReading !== c.fix && <span className="text-sm text-neutral-500">{c.fixReading}</span>}
                  </p>
                  {c.explanation && <p className="text-sm leading-relaxed text-neutral-700 dark:text-neutral-200">{c.explanation}</p>}
                  {c.hint && <p className="text-xs text-neutral-400">Hint was: {c.hint}</p>}
                  {c.tags.length > 0 && (
                    <p className="flex flex-wrap gap-1.5">
                      {c.tags.map((t) => (
                        <TagChip key={t.text} tag={t} />
                      ))}
                    </p>
                  )}
                  {!dismissed && <MakeCard entryId={id} correctionId={c.id} saved={cards?.byCorrection[c.id] ?? 0} />}
                  {!readOnly && (
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      {c.queueable && !dismissed && (
                        <button
                          type="button"
                          onClick={() => onQueue(c.id)}
                          disabled={q?.kind === "pending" || q?.kind === "done"}
                          className="font-semibold text-indigo-600 hover:underline disabled:opacity-60 dark:text-indigo-400"
                        >
                          {q?.kind === "pending" ? "Queueing…" : q?.kind === "done" ? q.message : "Queue this word"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDismiss(c.id, !dismissed)}
                        disabled={pending && busyId === c.id}
                        className="text-neutral-400 transition hover:text-neutral-700 dark:hover:text-neutral-200"
                      >
                        {dismissed ? "Undo dismiss" : "Dismiss (this was fine)"}
                      </button>
                      {q?.kind === "error" && <span className="text-red-600 dark:text-red-300">{q.message}</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {revisedText && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Your revision</h2>
          <div className={`${CARD} flex flex-col gap-2`}>
            <p lang="ja" className="whitespace-pre-wrap text-[17px] leading-relaxed [overflow-wrap:anywhere]">
              {revisedText}
            </p>
            {revisionNotes.length > 0 && (
              <div className="flex flex-col gap-1 border-t border-neutral-100 pt-2 dark:border-neutral-800">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">New in the revision</p>
                <ul className="flex flex-col gap-1">
                  {revisionNotes.map((n, i) => (
                    <li key={i} className="text-sm leading-relaxed text-neutral-700 dark:text-neutral-200">
                      {n.quote && (
                        <span lang="ja" className="mr-1.5 text-neutral-500">
                          「{n.quote}」
                        </span>
                      )}
                      {n.note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}

      {natural && (
        <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Natural version</h2>
            {natural.reading && (
              <label className="flex items-center gap-1.5 text-xs text-neutral-500">
                <input type="checkbox" checked={furigana} onChange={(e) => setFurigana(e.target.checked)} className="size-4" />
                Furigana
              </label>
            )}
          </div>
          <div className={`${CARD} flex flex-col gap-2`}>
            {furigana && natural.reading ? (
              <Furigana japanese={natural.text} reading={natural.reading} className="whitespace-pre-wrap text-[17px] leading-[2.2]" />
            ) : (
              <p lang="ja" className="whitespace-pre-wrap text-[17px] leading-relaxed">
                {natural.text}
              </p>
            )}
            {natural.gloss && <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">{natural.gloss}</p>}
            {natural.notes && <p className="text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">{natural.notes}</p>}
            <MakeCard entryId={id} correctionId={null} natural={natural} saved={cards?.natural ?? 0} />
          </div>
        </section>
      )}

      {usedWell.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Used well</h2>
          <ul className="flex flex-col gap-2">
            {usedWell.map((u, i) => (
              <li key={i} className="flex flex-col gap-1 rounded-xl border border-emerald-100 bg-emerald-50/60 px-3 py-2.5 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                {u.quote && (
                  <p lang="ja" className="text-[15px] text-neutral-800 dark:text-neutral-100">
                    {u.quote}
                  </p>
                )}
                {u.note && <p className="text-sm text-neutral-600 dark:text-neutral-300">{u.note}</p>}
                {u.tags.length > 0 && (
                  <p className="flex flex-wrap gap-1.5">
                    {u.tags.map((t) => (
                      <TagChip key={t.text} tag={t} />
                    ))}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!readOnly && (
        <div className="flex flex-col items-start gap-1.5">
          <button type="button" onClick={onClose} disabled={pending && busyId === "close"} className={PRIMARY_BUTTON}>
            {pending && busyId === "close" ? "Closing…" : "Close entry"}
          </button>
          <p className="text-xs text-neutral-400">Dismiss anything the review got wrong first; closing is final.</p>
        </div>
      )}

      {error && (
        <ErrorBox>
          <p>{error}</p>
        </ErrorBox>
      )}
    </div>
  );
}

/** An item tag: sky when it resolved to a library item, muted when not (as on the home feed). */
function TagChip({ tag }: { tag: { text: string; linked: boolean } }) {
  return (
    <span
      lang="ja"
      title={tag.linked ? "In the library" : "Not in the library"}
      className={`rounded-full border px-2 py-0.5 text-[11px] ${
        tag.linked ? "border-sky-200 text-sky-700 dark:border-sky-800 dark:text-sky-300" : "border-neutral-200 text-neutral-500 dark:border-neutral-700"
      }`}
    >
      {tag.text}
    </span>
  );
}

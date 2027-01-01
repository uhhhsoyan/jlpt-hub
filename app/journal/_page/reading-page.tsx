"use client";

import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { Furigana } from "@/app/furigana";
import type { MarginNote } from "@/lib/journal-core";
import type { EntryCardCounts } from "@/lib/output-cards";
import { attemptCorrection, checkCorrections, dismissCorrection, queueJournalWord, revealAll, revealCorrection, undismissCorrection } from "../actions";
import { PAPER_LABEL, PAPER_LINK, PaperError } from "../ui";
import { DateHeader, PageTopRow } from "./date-header";
import { EntryFooter } from "./entry-footer";
import { EntryPhotos } from "./entry-photos";
import { ChevronLeft, ChevronRight, CloseGlyph } from "./glyphs";
import { MakeCard } from "./make-card";
import { NoteBody, NoteGlyph, noteLabel, type NoteBusy } from "./note-body";
import type { ReadingView } from "./view";

/** Page width (px) from which the notes sit in a margin column beside the text (400 + 28 + 252, plus padding). */
const WIDE_PX = 736;
/** Vertical room between stacked margin notes, and between gutter glyphs. */
const MARGIN_GAP = 10;
const GLYPH_GAP = 18;

interface Anchor {
  top: number;
  height: number;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/**
 * Reading mode (docs/plans/11-journal-v2.md, "Reading mode", "Margin notes"): the same page and
 * text, now with marks. Wide: a 400px text column and a 252px margin whose notes sit level with
 * their span's first line, one expanded at a time. Narrow: a gutter of glyphs on the right and
 * one non-modal bottom sheet (no backdrop; the page still scrolls) that walks the notes.
 */
export function ReadingPage({ view, isToday, cards }: { view: ReadingView; isToday: boolean; cards?: EntryCardCounts }) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const marginItems = useRef(new Map<string, HTMLElement>());
  const [wide, setWide] = useState(false);
  const [anchors, setAnchors] = useState<Record<string, Anchor>>({});
  const [placed, setPlaced] = useState<Record<string, number>>({});
  const [marginMin, setMarginMin] = useState<number | undefined>(undefined);
  const [heightsTick, setHeightsTick] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetBox, setSheetBox] = useState<{ left: number; width: number } | null>(null);
  const [attempts, setAttempts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<{ id: string; kind: NoteBusy } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [queued, setQueued] = useState<Record<string, string>>({});
  const [pageError, setPageError] = useState<string | null>(null);
  const [furigana, setFurigana] = useState(true);
  const [, startTransition] = useTransition();

  const { notes, segments } = view;
  const hints = view.status === "hints";
  const readOnly = view.status === "closed";
  const cardsOpen = view.status !== "hints";
  const openNotes = notes.filter((n) => n.kind === "correction" && n.outcome === "open");
  const countsLine = `朱 ${view.counts.shu} · 花丸 ${view.counts.hanamaru} · 直せた ${view.counts.fixed}`;

  // Which segment is each note's first, so the margin and the gutter can measure its line.
  const firstOf = useMemo(() => {
    const seen = new Set<string>();
    return segments.map((seg) => {
      const ids = seg.ids.filter((id) => !seen.has(id));
      ids.forEach((id) => seen.add(id));
      return ids.join(" ");
    });
  }, [segments]);

  const measure = useCallback(() => {
    const el = textRef.current;
    if (!el) return;
    const base = el.getBoundingClientRect().top;
    const next: Record<string, Anchor> = {};
    el.querySelectorAll<HTMLElement>("[data-first-of]").forEach((span) => {
      const rect = span.getClientRects()[0] ?? span.getBoundingClientRect();
      for (const id of (span.dataset.firstOf ?? "").split(" ").filter(Boolean)) next[id] = { top: rect.top - base, height: rect.height };
    });
    setAnchors(next);
    if (root.current) {
      const r = root.current.getBoundingClientRect();
      setWide(r.width >= WIDE_PX);
      setSheetBox({ left: r.left, width: r.width });
    }
  }, []);

  // Measure on mount, on any resize of the page or the text, and once the fonts have swapped in.
  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(() => measure());
    if (textRef.current) ro.observe(textRef.current);
    if (root.current) ro.observe(root.current);
    window.addEventListener("resize", measure);
    let live = true;
    document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure, segments]);

  // Margin notes change height as they expand (or a card form opens): re-stack when they do.
  useEffect(() => {
    if (!wide) return;
    const ro = new ResizeObserver(() => setHeightsTick((t) => t + 1));
    marginItems.current.forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [wide, notes]);

  const expanded = wide ? (selected ?? openNotes[0]?.id ?? null) : null;

  // Stack the margin: each note at its line, pushed down when the one above would overlap.
  useLayoutEffect(() => {
    if (!wide) return;
    const out: Record<string, number> = {};
    let y = 0;
    for (const n of notes) {
      const top = Math.max(anchors[n.id]?.top ?? y, y);
      out[n.id] = top;
      y = top + (marginItems.current.get(n.id)?.offsetHeight ?? 24) + MARGIN_GAP;
    }
    // Reads laid-out heights, so it can only run after layout; it settles in one pass (no change, no update).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlaced((prev) => (notes.every((n) => prev[n.id] === out[n.id]) && Object.keys(prev).length === notes.length ? prev : out));
    // The column is at least as tall as its last note, so nothing below it is overlapped.
    setMarginMin(y > 0 ? y : undefined);
  }, [wide, notes, anchors, expanded, heightsTick]);

  const gutter = useMemo(() => {
    const out: Record<string, number> = {};
    let y = -Infinity;
    for (const n of notes) {
      const a = anchors[n.id];
      const want = a ? a.top + a.height / 2 - 12 : y + GLYPH_GAP;
      const top = Math.max(want, y + GLYPH_GAP);
      out[n.id] = top;
      y = top;
    }
    return out;
  }, [notes, anchors]);

  const sheetNote = !wide && selected ? (notes.find((n) => n.id === selected) ?? null) : null;

  // On the phone, bring the span into the top part of the screen, clear of the sheet.
  useEffect(() => {
    if (wide || !selected) return;
    const span = textRef.current?.querySelector<HTMLElement>(`[data-first-of~="${selected}"]`);
    if (!span) return;
    const rect = span.getBoundingClientRect();
    const topbar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-topbar-h")) * 16 || 0;
    if (rect.top < topbar + 12 || rect.bottom > window.innerHeight * 0.5) {
      window.scrollBy({ top: rect.top - topbar - window.innerHeight * 0.18, behavior: reduced ? "auto" : "smooth" });
    }
  }, [selected, wide, reduced]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selected) setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  function onSpan(ids: string[]) {
    if (selected && ids.includes(selected)) {
      setSelected(ids.length > 1 ? ids[(ids.indexOf(selected) + 1) % ids.length] : wide ? selected : null);
    } else setSelected(ids[0]);
  }

  function step(delta: number) {
    if (!selected) return;
    const i = notes.findIndex((n) => n.id === selected);
    const next = notes[(i + delta + notes.length) % notes.length];
    if (next) setSelected(next.id);
  }

  // ---- note actions --------------------------------------------------------------------------

  const attemptOf = (n: MarginNote) => (n.kind === "correction" ? (attempts[n.id] ?? n.attempt ?? n.quote) : "");

  function run(id: string, kind: NoteBusy, fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setErrors((e) => ({ ...e, [id]: "" }));
    setBusy({ id, kind });
    startTransition(async () => {
      const r = await fn();
      setBusy(null);
      if (!r.ok) {
        setErrors((e) => ({ ...e, [id]: r.error ?? "Something went wrong. Try again." }));
        return;
      }
      after?.();
      router.refresh();
    });
  }

  const actions = {
    onAttempt: (id: string, value: string) => setAttempts((a) => ({ ...a, [id]: value })),
    onSaveAttempt: (id: string) => {
      const n = notes.find((x) => x.id === id);
      if (!n || n.kind !== "correction" || attempts[id] === undefined || attempts[id] === (n.attempt ?? n.quote)) return;
      void attemptCorrection(view.id, id, attempts[id]);
    },
    onCheck: (id: string) => {
      const n = notes.find((x) => x.id === id);
      if (!n) return;
      run(id, "check", async () => {
        const saved = await attemptCorrection(view.id, id, attemptOf(n));
        if (!saved.ok) return saved;
        const r = await checkCorrections(view.id, [id]);
        return r.ok ? { ok: true } : r;
      });
    },
    onReveal: (id: string) => run(id, "reveal", () => revealCorrection(view.id, id)),
    onDismiss: (id: string, dismissed: boolean) => run(id, "dismiss", () => (dismissed ? dismissCorrection(view.id, id) : undismissCorrection(view.id, id))),
    onQueue: (id: string) => {
      setBusy({ id, kind: "queue" });
      startTransition(async () => {
        const r = await queueJournalWord(id);
        setBusy(null);
        if (r.ok) setQueued((q) => ({ ...q, [id]: r.created ? `✓ ${r.text}` : `${r.text} (seen again)` }));
        else setErrors((e) => ({ ...e, [id]: r.error }));
      });
    },
  };

  // "Check all": every open note whose attempt differs from the quote, in one recheck.
  const changed = openNotes.filter((n) => n.kind === "correction" && attemptOf(n).trim() !== n.quote.trim());
  function onCheckAll() {
    setPageError(null);
    setBusy({ id: "all", kind: "check" });
    startTransition(async () => {
      for (const n of changed) {
        const s = await attemptCorrection(view.id, n.id, attemptOf(n));
        if (!s.ok) {
          setBusy(null);
          setPageError(s.error);
          return;
        }
      }
      const r = await checkCorrections(view.id, changed.map((n) => n.id));
      setBusy(null);
      if (r.ok) router.refresh();
      else setPageError(r.error);
    });
  }

  function onRevealAll() {
    setPageError(null);
    setBusy({ id: "all", kind: "reveal" });
    startTransition(async () => {
      const r = await revealAll(view.id);
      setBusy(null);
      if (r.ok) router.refresh();
      else setPageError(r.error);
    });
  }

  const bodyProps = (n: MarginNote, size: "margin" | "sheet") => ({
    ...actions,
    note: n,
    entryId: view.id,
    attempt: attemptOf(n),
    busy: busy?.id === n.id ? busy.kind : busy?.id === "all" ? ("check" as NoteBusy) : null,
    error: errors[n.id] || null,
    readOnly,
    cardsOpen,
    cardsSaved: cards?.byCorrection[n.id] ?? 0,
    queued: queued[n.id] ?? null,
    size,
  });

  const allBusy = busy?.id === "all";
  const sheetIndex = sheetNote ? notes.indexOf(sheetNote) : -1;

  return (
    <div ref={root} className="j-fade">
      <article className="mx-auto w-full max-w-[680px] px-6 pb-16 @min-[46rem]/page:px-0 @min-[46rem]/page:pt-6">
        <PageTopRow mode="reading" isToday={isToday} counts={notes.length > 0 ? countsLine : null} />
        <DateHeader entryDate={view.entryDate} compact counts={notes.length > 0 ? countsLine : null} />

        {view.imagePaths.length > 0 && (
          <section aria-label="Your page" className="mt-3">
            <EntryPhotos paths={view.imagePaths} variant="strip" />
          </section>
        )}

        {view.overall && (
          <p className="j-mincho mt-2.5 max-w-[420px] text-[13px] leading-[1.7] text-ink-soft @min-[46rem]/page:mt-3 @min-[46rem]/page:text-[14px] @min-[46rem]/page:leading-[1.75]">
            <span lang="ja" className="mr-2 tracking-[.1em] text-shu">
              一言
            </span>
            {view.overall}
          </p>
        )}

        {(hints || notes.length === 0) && (
          <div className="mt-4 flex min-h-8 items-center gap-3 @min-[46rem]/page:mt-5 @min-[46rem]/page:justify-end @min-[46rem]/page:pr-0">
            {notes.length === 0 && <p className="j-mincho text-[13px] text-moss">間違いなし · nothing to fix</p>}
            {hints && (
              <span className="ml-auto flex items-center gap-4 @min-[46rem]/page:w-[252px] @min-[46rem]/page:ml-0">
                {changed.length > 1 && (
                  <button type="button" onClick={onCheckAll} disabled={allBusy} title="Check every fix you wrote" className={PAPER_LINK}>
                    <span lang="ja">{allBusy && busy?.kind === "check" ? "確かめています…" : "まとめて確かめる"}</span>
                  </button>
                )}
                <button type="button" onClick={onRevealAll} disabled={allBusy} title="Reveal all" className={`${PAPER_LINK} text-shu-small`}>
                  <span lang="ja">ぜんぶ見る</span> · Reveal all
                </button>
              </span>
            )}
          </div>
        )}
        {pageError && (
          <div className="mt-2">
            <PaperError>
              <p>{pageError}</p>
            </PaperError>
          </div>
        )}

        <div className={`flex gap-7 ${hints || notes.length === 0 ? "mt-2" : "mt-5 @min-[46rem]/page:mt-[22px]"}`}>
          <div className="relative min-w-0 flex-1 pr-3 @min-[46rem]/page:w-[400px] @min-[46rem]/page:flex-none @min-[46rem]/page:pr-0">
            <p ref={textRef} lang="ja" className="j-learner j-reading text-ink">
              {segments.map((seg, i) => {
                if (seg.ids.length === 0 || !seg.mark) return <Fragment key={i}>{seg.text}</Fragment>;
                const isSel = (selected !== null && seg.ids.includes(selected)) || (expanded !== null && seg.ids.includes(expanded));
                const first = firstOf[i];
                const label = notes.find((n) => n.id === seg.ids[0]);
                return (
                  <span
                    key={i}
                    role="button"
                    tabIndex={0}
                    data-first-of={first || undefined}
                    aria-pressed={isSel}
                    aria-label={label ? `${seg.text}: ${noteLabel(label)}` : seg.text}
                    onClick={() => onSpan(seg.ids)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSpan(seg.ids);
                      }
                    }}
                    className={`j-mark j-mark-${seg.mark} ${isSel ? "j-mark-selected" : ""}`}
                  >
                    {seg.text}
                  </span>
                );
              })}
            </p>
            {/* The phone's gutter: one glyph per note, level with its line. */}
            <div aria-label="Margin notes" className="absolute top-0 -right-3.5 w-6 @min-[46rem]/page:hidden">
              {notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setSelected(selected === n.id ? null : n.id)}
                  aria-label={noteLabel(n)}
                  aria-pressed={selected === n.id}
                  style={{ top: gutter[n.id] ?? 0 }}
                  className={`absolute left-0 flex size-6 items-center justify-center rounded-full transition-[top] duration-200 motion-reduce:transition-none ${
                    selected === n.id ? "bg-shu-mark/15" : ""
                  }`}
                >
                  <NoteGlyph note={n} />
                </button>
              ))}
            </div>
          </div>

          {/* The desktop margin: notes at their lines, one expanded. */}
          <aside aria-label="Margin notes" className="relative hidden w-[252px] shrink-0 @min-[46rem]/page:block" style={{ minHeight: marginMin }}>
            {notes.map((n) => {
              const open = expanded === n.id;
              return (
                <div
                  key={n.id}
                  ref={(el) => {
                    if (el) marginItems.current.set(n.id, el);
                    else marginItems.current.delete(n.id);
                  }}
                  style={{ top: placed[n.id] ?? 0 }}
                  className={`absolute inset-x-0 transition-[top] duration-200 motion-reduce:transition-none ${placed[n.id] === undefined ? "opacity-0" : ""}`}
                >
                  {open ? (
                    <div className={`flex flex-col gap-1.5 border-l-2 py-0.5 pl-3 ${n.kind === "praise" ? "border-moss" : n.kind === "correction" && n.outcome === "dismissed" ? "border-ink/25" : "border-shu-mark"}`}>
                      <button type="button" onClick={() => setSelected(n.id)} className="flex items-center gap-2 text-left">
                        <NoteGlyph note={n} />
                        <span className={`text-[11px] tracking-[.1em] uppercase ${n.kind === "praise" ? "text-moss" : "text-shu-small"}`}>{n.kind === "praise" ? "花丸" : noteLabel(n)}</span>
                      </button>
                      <NoteBody {...bodyProps(n, "margin")} />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSelected(n.id)}
                      className={`flex w-full items-start gap-2 text-left text-[12px] tracking-[.06em] hover:opacity-80 ${
                        n.kind === "praise" ? "text-moss" : n.kind === "correction" && n.outcome === "dismissed" ? "text-ink-soft" : "text-shu-small"
                      }`}
                    >
                      <span className="mt-[5px] flex">
                        <NoteGlyph note={n} />
                      </span>
                      <span lang="ja" className="min-w-0 truncate">
                        {noteLabel(n)}
                      </span>
                    </button>
                  )}
                </div>
              );
            })}
          </aside>
        </div>

        {view.intent && <p className="mt-4 text-[12px] text-ink-soft">Meant: {view.intent}</p>}
        {view.dropped > 0 && (
          <p className="mt-1 text-[11px] text-ink-soft">
            {view.dropped} note{view.dropped === 1 ? "" : "s"} from the review didn&apos;t line up with your text and {view.dropped === 1 ? "was" : "were"} left out.
          </p>
        )}

        {view.revisionNotes.length > 0 && (
          <section className="mt-6 flex max-w-[440px] flex-col gap-1.5">
            <h2 className={PAPER_LABEL}>
              <span lang="ja">直しで増えた間違い</span> · new in your fixes
            </h2>
            <ul className="flex flex-col gap-1">
              {view.revisionNotes.map((n, i) => (
                <li key={i} className="j-mincho text-[13px] leading-[1.7] text-ink">
                  {n.quote && (
                    <span lang="ja" className="j-klee mr-1.5 text-ink-soft">
                      「{n.quote}」
                    </span>
                  )}
                  {n.note}
                </li>
              ))}
            </ul>
          </section>
        )}

        {view.natural && (
          <section className="mt-[26px] flex max-w-[440px] flex-col gap-2">
            <div className="flex items-center gap-2.5">
              <h2 className={PAPER_LABEL}>
                <span lang="ja">先生の書き方</span>
              </h2>
              {view.natural.reading && (
                <button
                  type="button"
                  onClick={() => setFurigana((f) => !f)}
                  aria-pressed={furigana}
                  className="h-[26px] rounded-full border border-ink/20 px-2.5 text-[11px] text-ink hover:bg-paper-2"
                >
                  <span lang="ja">ふりがな</span>：{furigana ? "on" : "off"}
                </button>
              )}
            </div>
            {furigana && view.natural.reading ? (
              <Furigana japanese={view.natural.text} reading={view.natural.reading} className="j-mincho text-[16px] leading-[2.2] whitespace-pre-wrap text-ink" />
            ) : (
              <p lang="ja" className="j-mincho text-[16px] leading-[2.2] whitespace-pre-wrap text-ink">
                {view.natural.text}
              </p>
            )}
            {view.natural.gloss && <p className="text-[13px] leading-relaxed text-ink-soft">{view.natural.gloss}</p>}
            {view.natural.notes && <p className="text-[12px] leading-relaxed text-ink-soft">{view.natural.notes}</p>}
            <div className="flex flex-wrap gap-2">
              <MakeCard entryId={view.id} correctionId={null} natural={view.natural} saved={cards?.natural ?? 0} />
            </div>
          </section>
        )}

        <EntryFooter id={view.id} status={view.status} closedAt={view.closedAt} />
        {/* Room to scroll the last lines above the sheet. */}
        {sheetNote && <div aria-hidden="true" className="h-[45dvh]" />}
      </article>

      {sheetNote && (
        <section
          aria-label="Margin note"
          style={sheetBox ? { left: sheetBox.left, width: sheetBox.width } : undefined}
          className="j-fade fixed inset-x-0 bottom-0 z-30 flex max-h-[45dvh] flex-col rounded-t-[18px] bg-paper-3 shadow-[0_-8px_30px_rgba(43,38,34,.12)]"
        >
          <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-ink/25" aria-hidden="true" />
          <div className="flex shrink-0 items-center justify-between gap-2 px-5 pt-1">
            <div className="flex min-w-0 items-center gap-2.5">
              <NoteGlyph note={sheetNote} />
              <span className={`truncate text-[12px] tracking-[.1em] uppercase ${sheetNote.kind === "praise" ? "text-moss" : "text-shu-small"}`}>
                {sheetNote.kind === "praise" ? "花丸" : noteLabel(sheetNote)}
              </span>
              <span className="shrink-0 text-[12px] text-ink-soft">
                {sheetIndex + 1} / {notes.length}
              </span>
            </div>
            <div className="flex shrink-0">
              <button type="button" onClick={() => step(-1)} aria-label="Previous note" className="flex size-10 items-center justify-center text-ink-soft hover:text-ink">
                <ChevronLeft size={16} />
              </button>
              <button type="button" onClick={() => step(1)} aria-label="Next note" className="flex size-10 items-center justify-center text-ink-soft hover:text-ink">
                <ChevronRight size={16} />
              </button>
              <button type="button" onClick={() => setSelected(null)} aria-label="Close the note" className="flex size-10 items-center justify-center text-ink-soft hover:text-ink">
                <CloseGlyph size={16} />
              </button>
            </div>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-2 pb-[max(24px,env(safe-area-inset-bottom))]">
            <NoteBody key={sheetNote.id} {...bodyProps(sheetNote, "sheet")} />
          </div>
        </section>
      )}
    </div>
  );
}

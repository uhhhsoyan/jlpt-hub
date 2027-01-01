"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { MAX_ENTRY_CHARS, MAX_INTENT_CHARS, pageDate } from "@/lib/journal-core";
import type { ThreadSummary } from "@/lib/types";
import { autosaveDraft, ensureTodayEntry, requestReview } from "../actions";
import { PAPER_INPUT, PAPER_LABEL, PAPER_PRIMARY, PAPER_QUIET, PaperError } from "../ui";
import { DateHeader, PageTopRow } from "./date-header";
import { EntryTutorPanel, useEntryTutor } from "./entry-tutor";
import { LinesGlyph, PenGlyph } from "./glyphs";
import type { ResurfaceView } from "./view";

/** Page width (px) from which the tutor opens as a panel over the right edge rather than a bottom sheet. */
const PANEL_PX = 736;

/** Idle time before an autosave. */
const AUTOSAVE_MS = 1500;

/** The two conventions, as the empty page's placeholder (never a paragraph of instructions). */
const PLACEHOLDER = "今日のこと、ひとこと。\n\n[english] … 言い方がわからない時は [umbrella] と書いて、そのまま続ける\n紙に書く時 … 漢字が出てこない言葉はかなで書いて、丸で囲む";

interface WritingPageProps {
  /** Null on today's blank page: the row is created on the first keystroke. */
  id: string | null;
  entryDate: string;
  isToday: boolean;
  initialText: string;
  initialIntent: string;
  resurfaced: ResurfaceView | null;
  /** The entry's tutor threads (none yet on a blank page). */
  threads?: ThreadSummary[];
}

type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * Writing mode (docs/plans/11-journal-v2.md, "The page"): the dated page and a textarea styled
 * as the page, autosaved (1.5 s idle, on blur, before the review), the intent line and the
 * `[english]` gap behind two toolbar buttons, and 先生に読んでもらう. The toolbar sticks to the
 * bottom of the screen, above the keyboard on a phone. Once the entry has a row, a small 先生
 * button opens the tutor with the entry as its context (a panel over the right edge, or the
 * phone's sheet); the page itself stays as it is.
 */
export function WritingPage({ id: initialId, entryDate, isToday, initialText, initialIntent, resurfaced, threads = [] }: WritingPageProps) {
  const router = useRouter();
  const [text, setText] = useState(initialText);
  const [intent, setIntent] = useState(initialIntent);
  const [showIntent, setShowIntent] = useState(initialIntent.trim().length > 0);
  const [save, setSave] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [, startTransition] = useTransition();
  const area = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [entryId, setEntryId] = useState<string | null>(initialId);
  const [panelWide, setPanelWide] = useState(false);
  const tutor = useEntryTutor(threads);
  const tutorFrameRef = useRef<HTMLDivElement>(null);
  const tutorButtonRef = useRef<HTMLButtonElement>(null);

  const idRef = useRef<string | null>(initialId);
  const ensuring = useRef<Promise<string | null> | null>(null);
  const latest = useRef({ text: initialText, intent: initialIntent });
  const saved = useRef({ text: initialText, intent: initialIntent });
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getId = useCallback(async (): Promise<string | null> => {
    if (idRef.current) return idRef.current;
    if (!ensuring.current) {
      ensuring.current = ensureTodayEntry().then((r) => {
        if (r.ok) {
          idRef.current = r.id;
          setEntryId(r.id);
          return r.id;
        }
        ensuring.current = null;
        setError(r.error);
        return null;
      });
    }
    return ensuring.current;
  }, []);

  const doSave = useCallback(async (): Promise<boolean> => {
    const snap = { ...latest.current };
    if (snap.text === saved.current.text && snap.intent === saved.current.intent) return true;
    // Nothing typed yet on a blank page: no row to make.
    if (!idRef.current && !snap.text.trim() && !snap.intent.trim()) return true;
    const id = await getId();
    if (!id) return false;
    setSave("saving");
    const r = await autosaveDraft(id, snap.text, snap.intent.trim() || null);
    if (!r.ok) {
      setSave("error");
      setError(r.error);
      return false;
    }
    saved.current = snap;
    setSave("saved");
    setError(null);
    return true;
  }, [getId]);

  /** Saves now, after any save already running. */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    chain.current = chain.current.then(doSave, doSave);
    return chain.current;
  }, [doSave]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
  }, [flush]);

  // Leaving the page (tab hidden, navigation away) saves what is there.
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && void flush();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  // Which frame the tutor opens in follows the page's width.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const read = () => setPanelWide(el.getBoundingClientRect().width >= PANEL_PX);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Esc closes the tutor (after a popover inside it has taken its own Esc).
  const { open: tutorOpen, close: closeTutor } = tutor;
  useEffect(() => {
    if (!tutorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      const inTutor = !!tutorFrameRef.current?.contains(document.activeElement);
      closeTutor();
      if (inTutor) tutorButtonRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tutorOpen, closeTutor]);

  // The textarea grows with the text, so the page scrolls as one sheet of paper.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  function onText(value: string) {
    setText(value);
    latest.current = { ...latest.current, text: value };
    setSave((s) => (s === "saved" ? "idle" : s));
    schedule();
  }

  function onIntent(value: string) {
    setIntent(value);
    latest.current = { ...latest.current, intent: value };
    schedule();
  }

  /** `[ english ]`: brackets at the caret (or around the selection), caret inside. */
  function insertGap() {
    const el = area.current;
    if (!el || reviewing) return;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? start;
    const inner = text.slice(start, end);
    onText(`${text.slice(0, start)}[${inner}]${text.slice(end)}`);
    const caret = inner ? start + inner.length + 2 : start + 1;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  function onReview() {
    if (reviewing || !text.trim()) return;
    setError(null);
    setReviewing(true);
    startTransition(async () => {
      if (!(await flush())) {
        setReviewing(false);
        return;
      }
      const id = idRef.current;
      if (!id) {
        setReviewing(false);
        return;
      }
      const snap = { ...latest.current };
      const r = await requestReview(id, { text: snap.text, intent: snap.intent.trim() || null });
      if (r.ok) {
        // Saved by the review itself; nothing left for the unmount flush to send.
        saved.current = snap;
        // The same URL now renders the page in reading mode.
        router.refresh();
        return;
      }
      setReviewing(false);
      setError(r.error);
    });
  }

  const tooLong = text.length > MAX_ENTRY_CHARS;

  return (
    <div ref={root} className="flex min-h-[calc(100dvh-var(--app-topbar-h))] flex-col">
      <div className="px-6 @min-[46rem]/page:px-0">
        <PageTopRow mode="writing" isToday={isToday} tutor={entryId ? { open: tutor.open, onToggle: tutor.toggle } : undefined} tutorButtonRef={tutorButtonRef} />
        <DateHeader entryDate={entryDate} reading={reviewing} />
        {reviewing && (
          <p role="status" className="j-mincho j-fade mt-2.5 text-[13px] text-ink-soft">
            <span lang="ja">先生が読んでいます…</span> <span className="text-[12px]">usually under a minute</span>
          </p>
        )}
      </div>

      <div className="flex-1 px-6 pt-[18px] @min-[46rem]/page:px-0">
        <label htmlFor="journal-text" className="sr-only">
          Today&apos;s entry, in Japanese
        </label>
        <textarea
          id="journal-text"
          ref={area}
          lang="ja"
          value={text}
          onChange={(e) => onText(e.target.value)}
          onBlur={() => void flush()}
          readOnly={reviewing}
          placeholder={PLACEHOLDER}
          autoFocus={isToday && !initialText}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          rows={8}
          className="j-learner block min-h-[40dvh] w-full resize-none border-0 bg-transparent p-0 text-ink caret-shu outline-none placeholder:text-ink-soft/55"
        />
        <p aria-live="polite" className="mt-2 flex justify-end gap-3 text-[11px] text-ink-soft">
          {tooLong && <span className="text-shu-small">{text.length} / {MAX_ENTRY_CHARS}</span>}
          <span>{save === "saving" ? "saving…" : save === "saved" ? "saved" : save === "error" ? "not saved" : "\u00a0"}</span>
        </p>
        {error && (
          <div className="mt-3">
            <PaperError>
              <p>{error}</p>
              {!reviewing && text.trim() && (
                <button type="button" onClick={onReview} className="self-start font-semibold underline">
                  Try again
                </button>
              )}
            </PaperError>
          </div>
        )}
      </div>

      {resurfaced && !reviewing && (
        <div className="flex flex-col gap-1.5 px-6 pt-6 pb-3 @min-[46rem]/page:px-0">
          <span className={PAPER_LABEL}>{resurfaced.label}</span>
          <Link href={`/journal/${resurfaced.id}`} lang="ja" className="j-mincho text-[14px] leading-[1.7] text-ink-soft hover:text-ink">
            {resurfaced.monthDay} · {resurfaced.sentence} →
          </Link>
        </div>
      )}

      <div className="sticky bottom-0 z-10 mt-2 border-t border-ink/18 bg-paper/92 backdrop-blur-sm @min-[46rem]/page:rounded-t-xl">
        {showIntent && (
          <label className="flex flex-col gap-1 px-6 pt-3 @min-[46rem]/page:px-3">
            <span className={PAPER_LABEL}>Intent · what you meant, in English</span>
            <input
              type="text"
              value={intent}
              onChange={(e) => onIntent(e.target.value)}
              onBlur={() => void flush()}
              maxLength={MAX_INTENT_CHARS}
              readOnly={reviewing}
              placeholder="It rained, so I stayed in and read."
              className={`${PAPER_INPUT} h-10`}
            />
          </label>
        )}
        <div className="flex items-center gap-1.5 px-3 pt-2.5 pb-[max(12px,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => setShowIntent((s) => !s)}
            aria-expanded={showIntent}
            aria-label="Add what you meant, in English"
            className={`${PAPER_QUIET} text-[13px] text-ink`}
          >
            <LinesGlyph size={18} />
            <span>Intent</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={insertGap}
            disabled={reviewing}
            aria-label="Insert an [english] gap"
            title="[english] means “I don't know how to say this”"
            className={`${PAPER_QUIET} text-[13px] text-ink`}
          >
            [ english ]
          </button>
          <span className="flex-1" />
          <button type="button" onClick={onReview} disabled={reviewing || !text.trim() || tooLong} title="Ask the tutor to read it" className={PAPER_PRIMARY}>
            <PenGlyph size={16} />
            <span lang="ja">{reviewing ? "読んでいます…" : "先生に読んでもらう"}</span>
            <span className="sr-only"> (ask the tutor to read it)</span>
          </button>
        </div>
      </div>

      {entryId && (
        <EntryTutorPanel
          tutor={tutor}
          frame={panelWide ? "overlay" : "sheet"}
          entryId={entryId}
          label={`${pageDate(entryDate).monthDay}の日記`}
          threads={threads}
          frameRef={tutorFrameRef}
        />
      )}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { Furigana } from "@/app/furigana";
import {
  isSelfNote,
  isWordSelection,
  pageDate,
  selectionSentence,
  tutorAboutLine,
  type MarginCorrection,
  type MarginNote,
  type MarginPraise,
  type MarginSelfNote,
  type MarginTutorNote,
  type TextSelection,
} from "@/lib/journal-core";
import type { ThreadSummary } from "@/lib/types";
import type { SaveNoteInput } from "@/app/_tutor/types";
import type { EntryCardCounts } from "@/lib/output-cards";
import {
  addJournalNote,
  answerJournalQuestion,
  attemptCorrection,
  checkCorrections,
  dismissCorrection,
  queueJournalWord,
  queueSelectedWord,
  resolveNote,
  revealAll,
  revealCorrection,
  saveQuestionInsight,
  saveTutorNote,
  undismissCorrection,
  updateJournalNote,
} from "../actions";
import { PAPER_LABEL, PAPER_LINK, PaperError } from "../ui";
import { DateHeader, PageTopRow } from "./date-header";
import { EntryFooter } from "./entry-footer";
import { EntryPhotos } from "./entry-photos";
import { ChevronLeft, ChevronRight, CloseGlyph } from "./glyphs";
import { MakeCard, SelectionCard } from "./make-card";
import { NoteBody, NoteGlyph, noteHeading, noteLabel, noteTone, type NoteBusy } from "./note-body";
import { selectionToRange } from "./selection";
import { SelectionMiniBar, SelectionToolbar, type SelectionAction, type SelectionBox } from "./selection-bar";
import { EntryTutorPanel, TUTOR_DOCK_PX, useEntryTutor, type TutorFrame } from "./entry-tutor";
import { ResolvedList, SelfNoteBody, TutorNoteBody, type SelfBusy } from "./self-note";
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

/** A draft in the margin (desktop) or the sheet (phone): a card from the selection. (Ask opens the tutor instead.) */
interface Draft {
  kind: "card";
  range: TextSelection;
  sentence: string;
  /** The selection's top, relative to the text: where the draft sits in the margin. */
  top: number;
}

const TONE_BORDER = { shu: "border-shu-mark", moss: "border-moss", ai: "border-ai-ink", soft: "border-ink/25" } as const;
const TONE_TEXT = { shu: "text-shu-small", moss: "text-moss", ai: "text-ai-ink", soft: "text-ink-soft" } as const;
const TONE_BG = { shu: "bg-shu-mark/15", moss: "bg-moss/15", ai: "bg-ai-ink/15", soft: "bg-ink/10" } as const;

function useMedia(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const read = () => setOn(mq.matches);
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, [query]);
  return on;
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
 * The tutor (phase C) sits beside it: a third column when the frame is wide enough, the same
 * panel over the right edge below that, and on a phone its own sheet, never open together with
 * the note sheet.
 */
export function ReadingPage({ view, isToday, cards, threads = [] }: { view: ReadingView; isToday: boolean; cards?: EntryCardCounts; threads?: ThreadSummary[] }) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  /** A press on the phone's mini-bar has started: keep the bar while the selection clears under it. */
  const holdRef = useRef(false);
  const coarse = useMedia("(pointer: coarse)");
  const marginItems = useRef(new Map<string, HTMLElement>());
  const [wide, setWide] = useState(false);
  const [dockable, setDockable] = useState(false);
  const [anchors, setAnchors] = useState<Record<string, Anchor>>({});
  const [placed, setPlaced] = useState<Record<string, number>>({});
  const [marginMin, setMarginMin] = useState<number | undefined>(undefined);
  const [heightsTick, setHeightsTick] = useState(0);
  const [selected, setSelectedNote] = useState<string | null>(null);
  const [sheetBox, setSheetBox] = useState<{ left: number; width: number } | null>(null);
  const [attempts, setAttempts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<{ id: string; kind: NoteBusy } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [queued, setQueued] = useState<Record<string, string>>({});
  const [pageError, setPageError] = useState<string | null>(null);
  const [furigana, setFurigana] = useState(true);
  const [sel, setSel] = useState<{ range: TextSelection; box: SelectionBox; colWidth: number } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selfBusy, setSelfBusy] = useState<{ id: string; kind: SelfBusy } | null>(null);
  const [insights, setInsights] = useState<Record<string, boolean>>({});
  const [focusId, setFocusId] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [sheetH, setSheetH] = useState(0);
  const [tutorSheetH, setTutorSheetH] = useState(0);
  const [, startTransition] = useTransition();
  const tutor = useEntryTutor(threads);
  const tutorFrameRef = useRef<HTMLDivElement>(null);
  const tutorButtonRef = useRef<HTMLButtonElement>(null);
  const tutorFrame: TutorFrame = wide ? (dockable ? "dock" : "overlay") : "sheet";
  const tutorSheetOpen = tutor.open && tutorFrame === "sheet";

  /** Opening a note on the phone closes the tutor's sheet: one sheet at a time. */
  function setSelected(id: string | null) {
    setSelectedNote(id);
    if (id && !wide) tutor.close();
  }

  const { notes, segments, resolved } = view;
  const reviewNotes = notes.filter((n) => n.kind === "correction" || n.kind === "praise");
  const hints = view.status === "hints";
  const readOnly = view.status === "closed";
  const cardsOpen = view.status !== "hints";
  const openNotes = notes.filter((n) => n.kind === "correction" && n.outcome === "open");
  const countsLine = `朱 ${view.counts.shu} · 花丸 ${view.counts.hanamaru} · 直せた ${view.counts.fixed}`;
  const hasReview = reviewNotes.length > 0;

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
      setDockable(r.width >= TUTOR_DOCK_PX);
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
  }, [wide, notes, draft]);

  // One thing open at a time: a draft (Ask, Card) closes whatever note was open.
  const expanded = wide && !draft ? (selected ?? openNotes[0]?.id ?? null) : null;

  // The margin's rows in reading order; a draft sits among them at its selection.
  const marginOrder = useMemo(() => {
    const ids = notes.map((n) => ({ id: n.id, start: n.start ?? Number.MAX_SAFE_INTEGER }));
    if (wide && draft) {
      const at = ids.findIndex((x) => x.start > draft.range.start);
      ids.splice(at === -1 ? ids.length : at, 0, { id: "draft", start: draft.range.start });
    }
    return ids.map((x) => x.id);
  }, [notes, draft, wide]);

  // Stack the margin: each note at its line, pushed down when the one above would overlap.
  useLayoutEffect(() => {
    if (!wide) return;
    const out: Record<string, number> = {};
    let y = 0;
    for (const id of marginOrder) {
      const want = id === "draft" ? draft?.top : anchors[id]?.top;
      const top = Math.max(want ?? y, y);
      out[id] = top;
      y = top + (marginItems.current.get(id)?.offsetHeight ?? 24) + MARGIN_GAP;
    }
    // Reads laid-out heights, so it can only run after layout; it settles in one pass (no change, no update).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlaced((prev) => (marginOrder.every((id) => prev[id] === out[id]) && Object.keys(prev).length === marginOrder.length ? prev : out));
    // The column is at least as tall as its last note, so nothing below it is overlapped.
    setMarginMin(y > 0 ? y : undefined);
  }, [wide, marginOrder, draft, anchors, expanded, heightsTick]);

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

  const sheetNote = !wide && selected && !draft ? (notes.find((n) => n.id === selected) ?? null) : null;
  const sheetDraft = !wide ? draft : null;
  const sheetOpen = sheetNote !== null || sheetDraft !== null;
  const sheetKey = sheetDraft ? "draft" : (sheetNote?.id ?? null);

  // The sheet's height, so the phone's mini-bar can sit above it (re-observed when the sheet's content changes).
  useEffect(() => {
    const el = sheetRef.current;
    if (!sheetKey || !el) return;
    const ro = new ResizeObserver(() => setSheetH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [sheetKey]);

  // A selection inside the text (debounced): the toolbar's or mini-bar's subject. Leaving the text drops it.
  useEffect(() => {
    let timer: number | undefined;
    const read = () => {
      const el = textRef.current;
      const col = colRef.current;
      const s = window.getSelection();
      const range = el ? selectionToRange(el, s, view.text) : null;
      if (!range || !s || !col) {
        if (!holdRef.current) setSel(null);
        return;
      }
      const r = s.getRangeAt(0).getBoundingClientRect();
      const c = col.getBoundingClientRect();
      setSel({ range, box: { top: r.top - c.top, bottom: r.bottom - c.top, left: r.left - c.left, width: r.width }, colWidth: c.width });
    };
    const on = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 120);
    };
    document.addEventListener("selectionchange", on);
    return () => {
      document.removeEventListener("selectionchange", on);
      window.clearTimeout(timer);
    };
  }, [view.text]);

  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), 3200);
    return () => window.clearTimeout(t);
  }, [flash]);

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

  // The tutor's sheet on the phone: its height, so the mini-bar and the toast sit above it.
  useEffect(() => {
    const el = tutorSheetOpen ? tutorFrameRef.current?.querySelector<HTMLElement>(".tutor-sheet") : null;
    if (!el) return;
    const ro = new ResizeObserver(() => setTutorSheetH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [tutorSheetOpen]);

  // Esc closes the closest thing: the tutor when focus is in it, else a draft, the open note, then the tutor.
  // A popover inside the tutor (the thread switcher) takes its own Esc first and marks it handled.
  const { open: tutorOpen, close: closeTutor } = tutor;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      const inTutor = tutorOpen && !!tutorFrameRef.current?.contains(document.activeElement);
      if (inTutor) {
        closeTutor();
        tutorButtonRef.current?.focus({ preventScroll: true });
      } else if (draft) setDraft(null);
      else if (selected) setSelectedNote(null);
      else if (tutorOpen) closeTutor();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, draft, tutorOpen, closeTutor]);

  function onSpan(ids: string[]) {
    // A drag that ends on a mark is a selection, not a tap on the mark.
    if (window.getSelection()?.isCollapsed === false) return;
    if (draft) setDraft(null);
    if (selected && ids.includes(selected)) {
      setSelected(ids.length > 1 ? ids[(ids.indexOf(selected) + 1) % ids.length] : wide ? selected : null);
    } else setSelected(ids[0]);
  }

  // ---- selection actions (phase B) ---------------------------------------------------------------

  function clearSelection() {
    holdRef.current = false;
    window.getSelection()?.removeAllRanges();
    setSel(null);
  }

  function onSelectionAction(action: SelectionAction) {
    const s = sel;
    if (!s) return;
    const { range } = s;
    clearSelection();
    if (action === "ask") {
      // Ask opens the tutor with the selection as its chip (phase C); the one-shot question note is retired.
      if (!wide) {
        setSelectedNote(null);
        setDraft(null);
      }
      tutor.ask(range);
      return;
    }
    if (action === "card") {
      setSelected(null);
      if (!wide) tutor.close();
      setDraft({ kind: "card", range, sentence: selectionSentence(view.text, range.start, range.end).text, top: s.box.top });
      return;
    }
    if (action === "note") {
      setSelfBusy({ id: "new", kind: "save" });
      startTransition(async () => {
        const r = await addJournalNote(view.id, range, "note");
        setSelfBusy(null);
        if (!r.ok) {
          setFlash(r.error);
          return;
        }
        setDraft(null);
        setSelected(r.id);
        setFocusId(r.id);
        router.refresh();
      });
      return;
    }
    startTransition(async () => {
      const r = await queueSelectedWord(view.id, range);
      setFlash(r.ok ? (r.created ? `✓ 単語帳へ · queued ${r.text}` : `${r.text} · already queued, seen again`) : r.error);
    });
  }

  function runAnswer(id: string) {
    setErrors((e) => ({ ...e, [id]: "" }));
    setSelfBusy({ id, kind: "answer" });
    startTransition(async () => {
      const r = await answerJournalQuestion(id);
      setSelfBusy(null);
      if (!r.ok) setErrors((e) => ({ ...e, [id]: r.error }));
      router.refresh();
    });
  }

  // ---- the tutor (phase C) ------------------------------------------------------------------------

  /** On the phone the tutor's sheet replaces the note sheet. */
  function clearSheetsForTutor() {
    if (wide) return;
    setSelectedNote(null);
    setDraft(null);
  }

  function onToggleTutor() {
    if (!tutor.open) clearSheetsForTutor();
    tutor.toggle();
  }

  /** 聞く on a correction or a 花丸: a new thread with the note's words as the chip and the note named in a hidden line. */
  function onAskTutor(id: string) {
    const n = notes.find((x) => x.id === id);
    if (!n || (n.kind !== "correction" && n.kind !== "praise")) return;
    const live = n.kind === "correction" ? { ...n, attempt: attempts[n.id] ?? n.attempt } : n;
    clearSheetsForTutor();
    tutor.askAbout(n.start !== null && n.end !== null ? { quote: n.quote, start: n.start, end: n.end } : null, tutorAboutLine(live));
  }

  function onOpenThread(threadId: string) {
    clearSheetsForTutor();
    tutor.openThread(threadId);
  }

  async function onSaveTutorNote(input: SaveNoteInput): Promise<{ ok: true } | { ok: false; error: string }> {
    const r = await saveTutorNote(view.id, input);
    if (!r.ok) return r;
    setFlash("✓ Saved to the margin");
    router.refresh();
    return { ok: true };
  }

  function onCardDone(saved: boolean) {
    setDraft(null);
    if (saved) {
      setFlash("✓ Card saved · in /journal/cards");
      router.refresh();
    }
  }

  function runSelf(id: string, kind: SelfBusy, fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setErrors((e) => ({ ...e, [id]: "" }));
    setSelfBusy({ id, kind });
    startTransition(async () => {
      const r = await fn();
      setSelfBusy(null);
      if (!r.ok) {
        setErrors((e) => ({ ...e, [id]: r.error ?? "Something went wrong. Try again." }));
        return;
      }
      after?.();
      router.refresh();
    });
  }

  const selfActions = {
    onSaveBody: (id: string, body: string) => runSelf(id, "save", () => updateJournalNote(id, body)),
    onResolve: (id: string, resolve: boolean) =>
      runSelf(id, "resolve", () => resolveNote(id, resolve), () => {
        if (resolve && selected === id) setSelected(null);
        if (!resolve) setSelected(id);
      }),
    onRetry: (id: string) => runAnswer(id),
    onSaveInsight: (id: string) => runSelf(id, "insight", () => saveQuestionInsight(id), () => setInsights((m) => ({ ...m, [id]: true }))),
  };

  const selfProps = (n: MarginSelfNote, size: "margin" | "sheet") => ({
    ...selfActions,
    note: n,
    busy: selfBusy?.id === n.id ? selfBusy.kind : null,
    error: errors[n.id] || null,
    insightSaved: insights[n.id] ?? false,
    autoFocus: focusId === n.id,
    size,
  });

  function draftPanel() {
    if (!draft) return null;
    return <SelectionCard key={`${draft.range.start}-${draft.range.end}`} entryId={view.id} sentence={draft.sentence} onDone={onCardDone} />;
  }

  const tutorProps = (n: MarginTutorNote, size: "margin" | "sheet") => ({
    note: n,
    busy: selfBusy?.id === n.id ? selfBusy.kind : null,
    error: errors[n.id] || null,
    size,
    onResolve: selfActions.onResolve,
    onOpenThread,
  });

  /** A note's expanded body, whichever kind it is. */
  function noteBody(n: MarginNote, size: "margin" | "sheet") {
    if (n.kind === "tutor") return <TutorNoteBody key={n.id} {...tutorProps(n, size)} />;
    if (isSelfNote(n)) return <SelfNoteBody key={n.id} {...selfProps(n, size)} />;
    return <NoteBody key={n.id} {...bodyProps(n, size)} />;
  }

  /** The first unanchored tutor note: "From the tutor" heads the end of the margin there. */
  const firstLooseTutor = notes.find((n) => n.kind === "tutor" && n.start === null)?.id ?? null;

  function step(delta: number) {
    if (!selected) return;
    const i = notes.findIndex((n) => n.id === selected);
    const next = notes[(i + delta + notes.length) % notes.length];
    if (next) setSelected(next.id);
  }

  // ---- note actions --------------------------------------------------------------------------

  const attemptOf = (n: MarginNote) => (n.kind === "correction" ? (attempts[n.id] ?? n.attempt ?? n.quote) : "");
  const asCorrection = (id: string) => {
    const n = notes.find((x) => x.id === id);
    return n && n.kind === "correction" ? n : null;
  };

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
      const n = asCorrection(id);
      if (!n || attempts[id] === undefined || attempts[id] === (n.attempt ?? n.quote)) return;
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
    onAskTutor,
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

  const bodyProps = (n: MarginCorrection | MarginPraise, size: "margin" | "sheet") => ({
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
  const selBusy = selfBusy?.id === "new";
  const bottomSheetH = sheetOpen ? sheetH : tutorSheetOpen ? tutorSheetH : 0;
  const selWord = sel ? isWordSelection(sel.range.quote) : false;

  return (
    <div ref={root} className="j-fade flex items-start">
      <div className="min-w-0 flex-1">
        <article className="mx-auto w-full max-w-[680px] px-6 pb-16 @min-[46rem]/page:px-0 @min-[46rem]/page:pt-6">
          <PageTopRow mode="reading" isToday={isToday} counts={hasReview ? countsLine : null} tutor={{ open: tutor.open, onToggle: onToggleTutor }} tutorButtonRef={tutorButtonRef} />
          <DateHeader entryDate={view.entryDate} compact counts={hasReview ? countsLine : null} />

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

          {(hints || !hasReview) && (
            <div className="mt-4 flex min-h-8 items-center gap-3 @min-[46rem]/page:mt-5 @min-[46rem]/page:justify-end @min-[46rem]/page:pr-0">
              {!hasReview && <p className="j-mincho text-[13px] text-moss">間違いなし · nothing to fix</p>}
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

          <div className={`flex gap-7 ${hints || !hasReview ? "mt-2" : "mt-5 @min-[46rem]/page:mt-[22px]"}`}>
            <div ref={colRef} className="relative min-w-0 flex-1 pr-3 @min-[46rem]/page:w-[400px] @min-[46rem]/page:flex-none @min-[46rem]/page:pr-0">
              {/* Every segment carries its offset (data-start) and only its own text: selectionToRange reads them. */}
              <p ref={textRef} lang="ja" className="j-learner j-reading text-ink">
                {segments.map((seg, i) => {
                  if (seg.ids.length === 0 || !seg.mark) {
                    return (
                      <span key={i} data-start={seg.start}>
                        {seg.text}
                      </span>
                    );
                  }
                  const isSel = (selected !== null && seg.ids.includes(selected)) || (expanded !== null && seg.ids.includes(expanded));
                  const first = firstOf[i];
                  const label = notes.find((n) => n.id === seg.ids[0]);
                  return (
                    <span
                      key={i}
                      role="button"
                      tabIndex={0}
                      data-start={seg.start}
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
                      className={`j-mark j-mark-${seg.mark} ${seg.noted && seg.mark !== "note" ? "j-mark-noted" : ""} ${isSel ? "j-mark-selected" : ""}`}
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
                      selected === n.id ? TONE_BG[noteTone(n)] : ""
                    }`}
                  >
                    <NoteGlyph note={n} />
                  </button>
                ))}
              </div>
              {sel && !coarse && <SelectionToolbar box={sel.box} columnWidth={sel.colWidth} word={selWord} busy={selBusy} onAction={onSelectionAction} />}
              {resolved.length > 0 && (
                <div className="mt-4 @min-[46rem]/page:hidden">
                  <ResolvedList notes={resolved} busyId={selfBusy?.kind === "resolve" ? selfBusy.id : null} onReopen={(id) => selfActions.onResolve(id, false)} />
                </div>
              )}
            </div>

            {/* The desktop margin: notes at their lines, one expanded. */}
            <aside aria-label="Margin notes" className="relative hidden w-[252px] shrink-0 @min-[46rem]/page:block" style={{ minHeight: marginMin }}>
              {marginOrder.map((id) => {
                const n = id === "draft" ? null : notes.find((x) => x.id === id);
                if (id !== "draft" && !n) return null;
                const ref = (el: HTMLDivElement | null) => {
                  if (el) marginItems.current.set(id, el);
                  else marginItems.current.delete(id);
                };
                const frame = `absolute inset-x-0 transition-[top] duration-200 motion-reduce:transition-none ${placed[id] === undefined ? "opacity-0" : ""}`;
                if (!n) {
                  return (
                    <div key="draft" ref={ref} style={{ top: placed[id] ?? 0 }} className={frame}>
                      <div className="flex flex-col gap-1.5 border-l-2 border-ai-ink py-0.5 pl-3">
                        <span className="text-[11px] tracking-[.1em] text-ai-ink uppercase">カード · card</span>
                        {draftPanel()}
                      </div>
                    </div>
                  );
                }
                const open = expanded === n.id;
                const tone = noteTone(n);
                return (
                  <div key={n.id} ref={ref} style={{ top: placed[n.id] ?? 0 }} className={frame}>
                    {n.id === firstLooseTutor && (
                      <p className={`${PAPER_LABEL} mb-1.5 border-t border-ink/12 pt-2`}>
                        <span lang="ja">先生より</span> · From the tutor
                      </p>
                    )}
                    {open ? (
                      <div className={`flex flex-col gap-1.5 border-l-2 py-0.5 pl-3 ${TONE_BORDER[tone]}`}>
                        <button type="button" onClick={() => setSelected(n.id)} className="flex items-center gap-2 text-left">
                          <NoteGlyph note={n} />
                          <span className={`text-[11px] tracking-[.1em] uppercase ${TONE_TEXT[tone]}`}>{noteHeading(n)}</span>
                        </button>
                        {noteBody(n, "margin")}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDraft(null);
                          setSelected(n.id);
                        }}
                        className={`flex w-full items-start gap-2 text-left text-[12px] tracking-[.06em] hover:opacity-80 ${TONE_TEXT[tone]}`}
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
              {resolved.length > 0 && (
                <div style={{ paddingTop: marginMin ?? 0 }}>
                  <ResolvedList notes={resolved} busyId={selfBusy?.kind === "resolve" ? selfBusy.id : null} onReopen={(id) => selfActions.onResolve(id, false)} />
                </div>
              )}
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
          {(sheetOpen || tutorSheetOpen) && <div aria-hidden="true" className="h-[45dvh]" />}
        </article>

        {sel && coarse && (
          <SelectionMiniBar
            word={selWord}
            busy={selBusy}
            bottom={bottomSheetH ? `${bottomSheetH + 8}px` : "calc(env(safe-area-inset-bottom) + 12px)"}
            frame={sheetBox}
            onHold={() => {
              holdRef.current = true;
              // A press that never becomes a tap must not leave the bar up after the selection is gone.
              window.setTimeout(() => {
                if (!holdRef.current) return;
                holdRef.current = false;
                if (window.getSelection()?.isCollapsed !== false) setSel(null);
              }, 800);
            }}
            onAction={onSelectionAction}
          />
        )}

        {flash && (
          <p
            role="status"
            style={{ bottom: bottomSheetH ? bottomSheetH + 12 : 24, ...(sheetBox ? { left: sheetBox.left, width: sheetBox.width } : {}) }}
            className="j-fade pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4"
          >
            <span lang="ja" className="rounded-full bg-ink px-4 py-2 text-[13px] text-paper shadow-[0_6px_20px_rgba(43,38,34,.22)]">
              {flash}
            </span>
          </p>
        )}

        {sheetDraft && (
          <section
            ref={sheetRef}
            aria-label="New card"
            style={sheetBox ? { left: sheetBox.left, width: sheetBox.width } : undefined}
            className="j-fade fixed inset-x-0 bottom-0 z-30 flex max-h-[45dvh] flex-col rounded-t-[18px] bg-paper-3 shadow-[0_-8px_30px_rgba(43,38,34,.12)]"
          >
            <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-ink/25" aria-hidden="true" />
            <div className="flex shrink-0 items-center justify-between gap-2 px-5 pt-1">
              <span className="truncate text-[12px] tracking-[.1em] text-ai-ink uppercase">カード · card</span>
              <button type="button" onClick={() => setDraft(null)} aria-label="Close" className="flex size-10 items-center justify-center text-ink-soft hover:text-ink">
                <CloseGlyph size={16} />
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-2 pb-[max(24px,env(safe-area-inset-bottom))]">{draftPanel()}</div>
          </section>
        )}

        {sheetNote && (
          <section
            ref={sheetRef}
            aria-label="Margin note"
            style={sheetBox ? { left: sheetBox.left, width: sheetBox.width } : undefined}
            className="j-fade fixed inset-x-0 bottom-0 z-30 flex max-h-[45dvh] flex-col rounded-t-[18px] bg-paper-3 shadow-[0_-8px_30px_rgba(43,38,34,.12)]"
          >
            <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-ink/25" aria-hidden="true" />
            <div className="flex shrink-0 items-center justify-between gap-2 px-5 pt-1">
              <div className="flex min-w-0 items-center gap-2.5">
                <NoteGlyph note={sheetNote} />
                <span className={`truncate text-[12px] tracking-[.1em] uppercase ${TONE_TEXT[noteTone(sheetNote)]}`}>{noteHeading(sheetNote)}</span>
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
              {noteBody(sheetNote, "sheet")}
            </div>
          </section>
        )}
      </div>

      <EntryTutorPanel
        tutor={tutor}
        frame={tutorFrame}
        entryId={view.id}
        label={`${pageDate(view.entryDate).monthDay}の日記`}
        threads={threads}
        onSaveNote={onSaveTutorNote}
        sheetFrame={sheetBox}
        frameRef={tutorFrameRef}
      />
    </div>
  );
}

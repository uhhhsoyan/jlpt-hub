"use client";

import { useCallback, useState, type Ref } from "react";
import { TutorPanel } from "@/app/_tutor/tutor-panel";
import type { SaveNoteInput } from "@/app/_tutor/types";
import type { ChatSelection, ThreadSummary } from "@/lib/types";

/**
 * Page width (px) from which the tutor sits as a third column beside the page: the 680px page
 * (400 text + 28 gap + 252 margin) plus the 380px panel, with a little slack. At 1440 with the
 * app sidebar collapsed (56) and the rail showing (280) the page frame is 1104, so it docks.
 */
export const TUTOR_DOCK_PX = 1072;

/** dock: a column that pushes the page · overlay: the same panel over the page's right edge · sheet: the phone's bottom sheet. */
export type TutorFrame = "dock" | "overlay" | "sheet";

export interface EntryTutorState {
  open: boolean;
  /** Mounted once first opened and kept (hidden) after, so closing never cuts off an answer mid-stream. */
  mounted: boolean;
  threadId: string | null;
  selection: ChatSelection | null;
  about: string | null;
}

/**
 * The tutor's state on an entry page (docs/plans/11-journal-v2.md, "The tutor beside the page").
 * - toggle: the 先生 glyph; opens on the newest thread (or a new one).
 * - ask: the selection toolbar's Ask; the selection becomes the chip. A closed panel opens on a
 *   new thread; an open one keeps its conversation and takes the chip.
 * - askAbout: 聞く on a margin note; always a new thread, with the note's quote as the chip and
 *   a hidden line naming the note.
 * - openThread: "Open thread" on a tutor note.
 */
export function useEntryTutor(threads: ThreadSummary[]) {
  const [state, setState] = useState<EntryTutorState>({ open: false, mounted: false, threadId: threads[0]?.id ?? null, selection: null, about: null });

  const toggle = useCallback(() => setState((s) => ({ ...s, open: !s.open, mounted: true })), []);
  const close = useCallback(() => setState((s) => (s.open ? { ...s, open: false } : s)), []);
  const ask = useCallback(
    (selection: ChatSelection) =>
      setState((s) => ({ ...s, open: true, mounted: true, threadId: s.open ? s.threadId : null, selection, about: null })),
    [],
  );
  const askAbout = useCallback(
    (selection: ChatSelection | null, about: string) => setState((s) => ({ ...s, open: true, mounted: true, threadId: null, selection, about })),
    [],
  );
  const openThread = useCallback((threadId: string) => setState((s) => ({ ...s, open: true, mounted: true, threadId })), []);
  const setThreadId = useCallback((threadId: string | null) => setState((s) => (s.threadId === threadId ? s : { ...s, threadId })), []);
  const clearSelection = useCallback(() => setState((s) => ({ ...s, selection: null, about: null })), []);

  return { ...state, toggle, close, ask, askAbout, openThread, setThreadId, clearSelection };
}

export type EntryTutor = ReturnType<typeof useEntryTutor>;

interface EntryTutorPanelProps {
  tutor: EntryTutor;
  frame: TutorFrame;
  entryId: string;
  /** "12月31日の日記" */
  label: string;
  threads: ThreadSummary[];
  onSaveNote?: (note: SaveNoteInput) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** The phone sheet's horizontal frame (the page column), when it is not the whole viewport. */
  sheetFrame?: { left: number; width: number } | null;
  /** The panel's outer element: the page uses it to tell whether Esc was pressed inside the tutor. */
  frameRef?: Ref<HTMLDivElement>;
}

const FRAME_CLASS: Record<Exclude<TutorFrame, "sheet">, string> = {
  dock: "sticky top-(--app-topbar-h) h-[calc(100dvh-var(--app-topbar-h))] w-[380px] shrink-0 self-start border-l border-ink/12",
  overlay:
    "fixed top-(--app-topbar-h) right-0 bottom-0 z-40 w-[380px] max-w-full border-l border-ink/12 shadow-[-8px_0_30px_rgba(43,38,34,.12)]",
};

/**
 * The tutor panel in its frame. Renders nothing until first opened; after that it stays
 * mounted and is hidden when closed, so a thread keeps streaming behind a closed panel.
 */
export function EntryTutorPanel({ tutor, frame, entryId, label, threads, onSaveNote, sheetFrame, frameRef }: EntryTutorPanelProps) {
  if (!tutor.mounted) return null;
  const panel = (
    <TutorPanel
      variant={frame === "sheet" ? "sheet" : "panel"}
      context={{ kind: "journal_entry", id: entryId, label }}
      threads={threads}
      activeThreadId={tutor.threadId}
      onActiveThreadChange={tutor.setThreadId}
      selection={tutor.selection}
      about={tutor.about}
      onClearSelection={tutor.clearSelection}
      onClose={tutor.close}
      onSaveNote={onSaveNote}
      sheetFrame={sheetFrame}
    />
  );
  return (
    <div ref={frameRef} className={!tutor.open ? "hidden" : frame === "sheet" ? "contents" : FRAME_CLASS[frame]}>
      {panel}
    </div>
  );
}

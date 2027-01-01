import type { ChatContextKind, ChatSelection, ThreadSummary } from "@/lib/types";
import type { ViewItem } from "@/lib/chat-view";

/** What the panel is attached to; `label` is shown in its header (e.g. "12月31日の日記"). */
export interface TutorContext {
  kind: ChatContextKind;
  id: string;
  label: string;
}

export type TutorVariant = "panel" | "sheet" | "page";

export interface TutorPanelProps {
  context?: TutorContext;
  /** The learner's selection in the attached text, shown as a chip above the composer. */
  selection?: ChatSelection | null;
  onClearSelection?: () => void;
  /**
   * A hidden line sent with the next message beside the selection (the margin note the panel
   * was opened from). Never shown; cleared with the selection (onClearSelection) once sent.
   */
  about?: string | null;
  /** The threads the switcher lists (an entry's, or all of them on /chat). */
  threads: ThreadSummary[];
  /** The thread to open; null or absent starts a new one. Changing it switches threads. */
  activeThreadId?: string | null;
  variant: TutorVariant;
  /** The active thread's items, when the server already rendered them (skips a round trip). */
  initialItems?: ViewItem[];
  /** Told when the panel opens, creates or leaves a thread. */
  onActiveThreadChange?: (threadId: string | null) => void;
  /** Told whenever the panel's thread list changes (a thread made, renamed or deleted here). */
  onThreadsChange?: (threads: ThreadSummary[]) => void;
  /** Shown as a back arrow in the header (the /chat page on a phone). */
  onBack?: () => void;
  /** Shown as a close button in the header (the panel and the sheet). */
  onClose?: () => void;
  /** The thread switcher in the header; off where the page lists threads itself. */
  showSwitcher?: boolean;
  /**
   * "Save as note" beside "Save as insight" on each answer (entry threads): stores the edited
   * text as a margin note. `selection` is the nearest selection before the answer, or null.
   */
  onSaveNote?: (note: SaveNoteInput) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** The sheet's horizontal frame (left and width in px), when the page column is not the whole viewport. */
  sheetFrame?: { left: number; width: number } | null;
}

export interface SaveNoteInput {
  threadId: string;
  body: string;
  selection: ChatSelection | null;
}

export type { ChatSelection, ThreadSummary };

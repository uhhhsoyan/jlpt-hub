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
}

export type { ChatSelection, ThreadSummary };

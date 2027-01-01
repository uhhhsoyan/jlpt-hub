/**
 * Shared look for the journal pages. The PAPER_* pieces are the journal v2 page's (paper
 * tokens, docs/plans/11-journal-v2.md); the neutral ones are still used by /journal/cards.
 * Plain components and class strings, usable from client components.
 */

export const PRIMARY_BUTTON =
  "rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-40";
export const SECONDARY_BUTTON =
  "rounded-lg border border-neutral-300 px-4 py-2.5 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800";
/** 17px text: iOS Safari zooms into any field under 16px. */
export const JA_TEXTAREA =
  "w-full rounded-xl border border-neutral-300 bg-white p-3 text-[17px] leading-relaxed outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:ring-indigo-900";
export const TEXT_INPUT =
  "w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-[17px] outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:ring-indigo-900";

export function ErrorBox({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
      {children}
    </div>
  );
}

// ---- Paper (journal v2) -----------------------------------------------------------------------

/** The ink pill: 先生に読んでもらう, 確かめる. 44px tall. */
export const PAPER_PRIMARY =
  "j-mincho inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-4 text-[15px] tracking-[.06em] text-paper transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ai-ink disabled:opacity-40";
/** A quiet text button on paper (答えを見る, Cancel). */
export const PAPER_QUIET =
  "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm text-ink-soft transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-ai-ink disabled:opacity-40";
/** A small text action inside a note (カード, 間違いじゃない). */
export const PAPER_LINK = "text-[12px] text-ink-soft transition-colors hover:text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-ai-ink";
/** A one-line field on paper: an underline, no box. 17px+ so iOS doesn't zoom. */
export const PAPER_INPUT =
  "w-full border-0 border-b-[1.5px] border-ink/35 bg-transparent px-0.5 text-[17px] text-ink outline-none placeholder:text-ink-soft/70 focus:border-ink";
/** A boxed multi-line field on paper (transcription review, card fields). */
export const PAPER_TEXTAREA =
  "w-full rounded-xl border border-ink/20 bg-paper-3 p-3 text-[17px] leading-relaxed text-ink outline-none focus:border-ink/50";
/** A panel on paper (transcription review's "What Claude read"). */
export const PAPER_PANEL = "rounded-2xl bg-paper-3 p-4";
/** A small caps label (あなたの直し, 先生の書き方). */
export const PAPER_LABEL = "text-[11px] uppercase tracking-[.12em] text-ink-soft";

export function PaperError({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex flex-col gap-1.5 border-l-2 border-shu-mark py-1 pl-3 text-sm text-shu">
      {children}
    </div>
  );
}

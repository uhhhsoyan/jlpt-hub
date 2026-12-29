import type { CorrectionOutcome, JournalSeverity, JournalStatus } from "@/lib/types";

/** Shared look for the journal pages: buttons, badges, error box. Plain components, usable from client ones. */

export const PRIMARY_BUTTON =
  "rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-40";
export const SECONDARY_BUTTON =
  "rounded-lg border border-neutral-300 px-4 py-2.5 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800";
/** 17px text: iOS Safari zooms into any field under 16px. */
export const JA_TEXTAREA =
  "w-full rounded-xl border border-neutral-300 bg-white p-3 text-[17px] leading-relaxed outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:ring-indigo-900";
export const TEXT_INPUT =
  "w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-[17px] outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:ring-indigo-900";
export const CARD = "rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900";

const STATUS_STYLE: Record<JournalStatus, string> = {
  draft: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300",
  transcript_review: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  hints: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  revealed: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300",
  closed: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
};

const STATUS_LABEL: Record<JournalStatus, string> = {
  draft: "Draft",
  transcript_review: "Transcription",
  hints: "Hints",
  revealed: "Revealed",
  closed: "Closed",
};

export function JournalStatusBadge({ status }: { status: JournalStatus }) {
  return <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[status]}`}>{STATUS_LABEL[status]}</span>;
}

/** Span highlight per severity: errors red, unnatural amber. Used for the text and the list dots alike. */
export const SEVERITY_MARK: Record<JournalSeverity, string> = {
  error: "bg-red-100 decoration-red-500 dark:bg-red-950/60 dark:decoration-red-400",
  unnatural: "bg-amber-100 decoration-amber-500 dark:bg-amber-950/60 dark:decoration-amber-400",
};

export const SEVERITY_DOT: Record<JournalSeverity, string> = {
  error: "bg-red-500",
  unnatural: "bg-amber-500",
};

export const SEVERITY_LABEL: Record<JournalSeverity, string> = {
  error: "Error",
  unnatural: "Unnatural",
};

const OUTCOME_STYLE: Record<CorrectionOutcome, string> = {
  open: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300",
  "self-fixed": "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  revealed: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300",
  dismissed: "bg-neutral-100 text-neutral-400 line-through dark:bg-neutral-800 dark:text-neutral-500",
};

const OUTCOME_LABEL: Record<CorrectionOutcome, string> = {
  open: "Open",
  "self-fixed": "Self-fixed",
  revealed: "Revealed",
  dismissed: "Dismissed",
};

export function OutcomeBadge({ outcome }: { outcome: CorrectionOutcome }) {
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${OUTCOME_STYLE[outcome]}`}>{OUTCOME_LABEL[outcome]}</span>;
}

export function ErrorBox({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
      {children}
    </div>
  );
}

/** The two writing conventions, one line each (docs/plans/10-journal.md, "The loop"). */
export function Conventions() {
  return (
    <ul className="flex flex-col gap-1 text-xs text-neutral-500 dark:text-neutral-400">
      <li>
        <code className="rounded bg-neutral-100 px-1 dark:bg-neutral-800">[english]</code> anywhere means &ldquo;I don&apos;t know how to say
        this&rdquo;: write <code className="rounded bg-neutral-100 px-1 dark:bg-neutral-800">[umbrella]</code> and keep going.
      </li>
      <li>On paper: when a kanji won&apos;t come, write the word in kana and circle it.</li>
    </ul>
  );
}

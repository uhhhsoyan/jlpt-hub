"use client";

import { useEffect, useRef, useState } from "react";
import type { MarginResolvable, MarginSelfNote, MarginTutorNote } from "@/lib/journal-core";
import { MAX_NOTE_CHARS } from "@/lib/journal-core";
import { PAPER_LINK, PAPER_TEXTAREA, PaperError } from "../ui";
import { noteLabel } from "./note-body";
import { SelfDot, TutorDot } from "./glyphs";

export type SelfBusy = "answer" | "resolve" | "save" | "insight" | null;

export interface SelfNoteActions {
  onSaveBody: (id: string, body: string) => void;
  onResolve: (id: string, resolved: boolean) => void;
  onRetry: (id: string) => void;
  onSaveInsight: (id: string) => void;
}

interface SelfNoteBodyProps extends SelfNoteActions {
  note: MarginSelfNote;
  busy: SelfBusy;
  error: string | null;
  insightSaved: boolean;
  /** Focus the note's field when it opens (a note he has just made). */
  autoFocus: boolean;
  size: "margin" | "sheet";
}

function Quote({ quote }: { quote: string }) {
  return (
    <p lang="ja" className="j-klee line-clamp-3 border-l-2 border-ai-ink/30 pl-2 text-[13px] leading-[1.6] text-ink-soft">
      {quote}
    </p>
  );
}

/**
 * His own margin note, expanded (docs/plans/11-journal-v2.md, "Highlight and ask"). A note is
 * a field that saves when it loses focus; a question shows what he asked and the tutor's
 * answer in mincho, or "reading…" while it comes, or a retry when the call failed. Both
 * resolve rather than delete: resolved, they leave the text and wait under "Resolved".
 */
export function SelfNoteBody({ note, busy, error, insightSaved, autoFocus, size, onSaveBody, onResolve, onRetry, onSaveInsight }: SelfNoteBodyProps) {
  const [body, setBody] = useState(note.body);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) field.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  const answerSize = size === "sheet" ? "text-[15px] leading-[1.8]" : "text-[13px] leading-[1.75]";

  return (
    <div className="flex flex-col gap-2">
      {note.start === null && <p className="text-[11px] text-ink-soft">These words are no longer in the text.</p>}
      <Quote quote={note.quote} />
      {note.kind === "note" ? (
        <label className="flex flex-col gap-1">
          <span className="sr-only">Your note</span>
          <textarea
            ref={field}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onBlur={() => {
              if (body.trim() !== note.body.trim()) onSaveBody(note.id, body);
            }}
            maxLength={MAX_NOTE_CHARS}
            rows={size === "sheet" ? 3 : 2}
            placeholder="メモ…"
            className={`j-klee ${PAPER_TEXTAREA} min-h-[64px] resize-y p-2 text-[17px] leading-[1.6]`}
          />
          {busy === "save" && <span className="text-[11px] text-ink-soft">Saving…</span>}
        </label>
      ) : (
        <>
          <p lang="ja" className="j-klee text-[15px] leading-[1.6] whitespace-pre-wrap text-ink">
            {note.body}
          </p>
          {note.answer ? (
            <p lang="ja" className={`j-mincho whitespace-pre-wrap text-ink ${answerSize}`}>
              {note.answer}
            </p>
          ) : busy === "answer" ? (
            <p className="j-mincho text-[13px] text-ink-soft">
              <span lang="ja">読んでいます…</span> · reading
            </p>
          ) : (
            <p className="flex flex-wrap items-center gap-2 text-[12px] text-ink-soft">
              No answer yet.
              <button type="button" onClick={() => onRetry(note.id)} className={`${PAPER_LINK} text-ai-ink`}>
                <span lang="ja">もう一度聞く</span> · Ask again
              </button>
            </p>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
        {note.kind === "question" && note.answer && (
          <button type="button" onClick={() => onSaveInsight(note.id)} disabled={busy === "insight" || insightSaved} className={PAPER_LINK} title="Log this answer as a study insight">
            {insightSaved ? "✓ Saved as insight" : busy === "insight" ? "…" : "Save as insight"}
          </button>
        )}
        <button type="button" onClick={() => onResolve(note.id, true)} disabled={busy === "resolve"} className={PAPER_LINK} title="Resolve: out of the text, kept under Resolved">
          <span lang="ja">解決</span> · Resolve
        </button>
      </div>
      {error && (
        <PaperError>
          <p>{error}</p>
        </PaperError>
      )}
    </div>
  );
}

/**
 * A tutor answer saved back to the page ("Save as note" in the tutor): the answer in mincho
 * under the words it is about, "Open thread" to pick the conversation up again, and Resolve.
 */
export function TutorNoteBody({ note, busy, error, size, onResolve, onOpenThread }: { note: MarginTutorNote; busy: SelfBusy; error: string | null; size: "margin" | "sheet"; onResolve: (id: string, resolved: boolean) => void; onOpenThread: (threadId: string) => void }) {
  const bodySize = size === "sheet" ? "text-[15px] leading-[1.8]" : "text-[13px] leading-[1.75]";
  return (
    <div className="flex flex-col gap-2">
      {note.quote && note.start === null && <p className="text-[11px] text-ink-soft">These words are no longer in the text.</p>}
      {note.quote && <Quote quote={note.quote} />}
      <p lang="ja" className={`j-mincho whitespace-pre-wrap text-ink ${bodySize}`}>
        {note.body}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
        {note.threadId && (
          <button type="button" onClick={() => onOpenThread(note.threadId as string)} className={`${PAPER_LINK} text-ai-ink`} title="Open the conversation this came from">
            Open thread
          </button>
        )}
        <button type="button" onClick={() => onResolve(note.id, true)} disabled={busy === "resolve"} className={PAPER_LINK} title="Resolve: out of the margin, kept under Resolved">
          <span lang="ja">解決</span> · Resolve
        </button>
      </div>
      {error && (
        <PaperError>
          <p>{error}</p>
        </PaperError>
      )}
    </div>
  );
}

/** "Resolved (n)": resolved notes, questions and tutor notes, closed by default, each reopenable. */
export function ResolvedList({ notes, busyId, onReopen }: { notes: MarginResolvable[]; busyId: string | null; onReopen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  if (notes.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`${PAPER_LINK} self-start`}>
        <span lang="ja">解決済み</span> · Resolved ({notes.length}) {open ? "▴" : "▾"}
      </button>
      {open && (
        <ul className="flex flex-col gap-2.5">
          {notes.map((n) => (
            <li key={n.id} className="flex items-start gap-2 text-[12px] text-ink-soft">
              <span className="mt-[5px] flex opacity-60">
                {n.kind === "tutor" ? <TutorDot orphan={n.start === null} /> : <SelfDot kind={n.kind} orphan={n.start === null} />}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span lang="ja" className="truncate">
                  {noteLabel(n)}
                </span>
                {n.quote && (
                  <span lang="ja" className="j-klee truncate text-[12px]">
                    「{n.quote}」
                  </span>
                )}
              </span>
              <button type="button" onClick={() => onReopen(n.id)} disabled={busyId === n.id} className={`${PAPER_LINK} shrink-0`}>
                <span lang="ja">戻す</span> · Reopen
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

"use client";

import { isSelfNote, type MarginCorrection, type MarginNote, type MarginPraise } from "@/lib/journal-core";
import { PAPER_INPUT, PAPER_LABEL, PAPER_LINK, PAPER_PRIMARY, PAPER_QUIET, PaperError } from "../ui";
import { ChatGlyph, MarkDot, SelfDot, TutorDot } from "./glyphs";
import { MakeCard } from "./make-card";

export type NoteBusy = "check" | "reveal" | "dismiss" | "queue" | null;

export interface NoteActions {
  onAttempt: (id: string, value: string) => void;
  onSaveAttempt: (id: string) => void;
  onCheck: (id: string) => void;
  onReveal: (id: string) => void;
  onDismiss: (id: string, dismissed: boolean) => void;
  onQueue: (id: string) => void;
  /** 聞く: open the tutor about this note (its quote as the chip, the note named in a hidden line). */
  onAskTutor: (id: string) => void;
}

interface NoteBodyProps extends NoteActions {
  /** A review note; his own notes and questions render with SelfNoteBody (self-note.tsx). */
  note: MarginCorrection | MarginPraise;
  entryId: string;
  /** The attempt field's current text (starts as his saved attempt, else the quote). */
  attempt: string;
  busy: NoteBusy;
  error: string | null;
  /** Closed entries: nothing changes any more. */
  readOnly: boolean;
  /** Cards need the whole entry revealed (the card actions' rule). */
  cardsOpen: boolean;
  cardsSaved: number;
  queued: string | null;
  /** The sheet is a little roomier than the 252px margin. */
  size: "margin" | "sheet";
}

const firstLineOf = (s: string) => s.split("\n")[0].trim();

/** What a collapsed note says: glyph and category, or 花丸 · the words. */
export function noteLabel(note: MarginNote): string {
  if (note.kind === "praise") return `花丸 · ${note.quote}`;
  if (note.kind === "tutor") return `先生 · ${firstLineOf(note.body)}`;
  if (isSelfNote(note)) return `${note.kind === "note" ? "メモ" : "あなたの質問"} · ${firstLineOf(note.body) || note.quote}`;
  if (note.outcome === "dismissed") return `間違いじゃない · ${note.quote}`;
  if (note.outcome === "self-fixed") return `${note.categoryLabel} · 直せた ✓`;
  return note.categoryLabel;
}

/** The category line above an expanded note. */
export function noteHeading(note: MarginNote): string {
  if (note.kind === "praise") return "花丸";
  if (note.kind === "tutor") return note.start === null ? "先生より · from the tutor" : "先生 · from the tutor";
  if (isSelfNote(note)) {
    const head = note.kind === "note" ? "メモ · your note" : "あなたの質問";
    return note.start === null ? `${head} · unanchored` : head;
  }
  return noteLabel(note);
}

/** The note's colour family: vermilion corrections, moss praise, indigo for his own, soft for set-aside. */
export function noteTone(note: MarginNote): "shu" | "moss" | "ai" | "soft" {
  if (note.kind === "praise") return "moss";
  if (isSelfNote(note) || note.kind === "tutor") return "ai";
  return note.outcome === "dismissed" ? "soft" : "shu";
}

export function NoteGlyph({ note }: { note: MarginNote }) {
  if (note.kind === "praise") return <MarkDot kind="praise" />;
  if (note.kind === "tutor") return <TutorDot orphan={note.start === null} />;
  if (isSelfNote(note)) return <SelfDot kind={note.kind} orphan={note.start === null} />;
  if (note.outcome === "dismissed") return <MarkDot kind="dismissed" />;
  return <MarkDot kind={note.severity} settled={note.outcome !== "open"} />;
}

/** 聞く: opens the tutor beside the page with this note's words as the chip. */
function AskLink({ onAsk }: { onAsk: () => void }) {
  return (
    <button
      type="button"
      onClick={onAsk}
      title="Ask the tutor about this"
      className="inline-flex min-h-8 items-center gap-1 rounded text-[12px] text-ai-ink hover:underline focus-visible:outline-2 focus-visible:outline-ai-ink"
    >
      <ChatGlyph size={14} />
      <span lang="ja">聞く</span>
      <span className="sr-only"> · ask the tutor about this</span>
    </button>
  );
}

/**
 * One margin note, expanded (docs/plans/11-journal-v2.md, "Margin notes"). A correction opens
 * on its hint with an attempt field prefilled with the quote: 確かめる checks that one attempt,
 * 答えを見る reveals it. Settled, it shows the quote struck through, the fix, the explanation in
 * the tutor's voice and his attempt beside it. Praise shows the words and why they are good.
 */
export function NoteBody(props: NoteBodyProps) {
  const { note, size } = props;
  const hintSize = size === "sheet" ? "text-[15px] leading-[1.75]" : "text-[13px] leading-[1.7]";
  if (note.kind === "praise") {
    return (
      <div className="flex flex-col gap-1.5">
        {note.start === null && <p className="text-[11px] text-ink-soft">These words are no longer in the text.</p>}
        <p lang="ja" className="j-klee text-[15px] leading-[1.6] text-ink">
          {note.quote}
        </p>
        {note.body && <p className={`j-mincho text-ink ${hintSize}`}>{note.body}</p>}
        <Tags tags={note.tags} />
        <div className="flex pt-0.5">
          <AskLink onAsk={() => props.onAskTutor(note.id)} />
        </div>
      </div>
    );
  }
  return note.outcome === "open" ? <HintState {...props} note={note} /> : <SettledState {...props} note={note} />;
}

function HintState({ note, attempt, busy, error, readOnly, size, onAttempt, onSaveAttempt, onCheck, onReveal, onAskTutor }: NoteBodyProps & { note: MarginCorrection }) {
  const working = busy === "check" || busy === "reveal";
  return (
    <div className="flex flex-col gap-3">
      <p className={`j-mincho text-ink ${size === "sheet" ? "text-[15px] leading-[1.75]" : "text-[13px] leading-[1.7]"}`}>{note.hint}</p>
      {!readOnly && (
        <>
          <label className="flex flex-col gap-1">
            <span className={PAPER_LABEL}>
              <span lang="ja">あなたの直し</span> · your fix
            </span>
            <input
              type="text"
              lang="ja"
              value={attempt}
              onChange={(e) => onAttempt(note.id, e.target.value)}
              onBlur={() => onSaveAttempt(note.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) onCheck(note.id);
              }}
              disabled={working}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className={`j-klee ${PAPER_INPUT} h-[46px] text-[19px] tracking-[.04em]`}
            />
          </label>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button type="button" onClick={() => onCheck(note.id)} disabled={working} title="Check my fix" className={PAPER_PRIMARY}>
              <span lang="ja">{busy === "check" ? "確かめています…" : "確かめる"}</span>
            </button>
            <button type="button" onClick={() => onReveal(note.id)} disabled={working} title="Show me the answer" className={PAPER_QUIET}>
              <span lang="ja">答えを見る</span>
            </button>
            <span className="flex-1" />
            <AskLink onAsk={() => onAskTutor(note.id)} />
          </div>
        </>
      )}
      {error && (
        <PaperError>
          <p>{error}</p>
        </PaperError>
      )}
    </div>
  );
}

function SettledState({ note, entryId, busy, error, readOnly, cardsOpen, cardsSaved, queued, size, onDismiss, onQueue, onAskTutor }: NoteBodyProps & { note: MarginCorrection }) {
  const r = note.reveal;
  const dismissed = note.outcome === "dismissed";
  if (!r) return null;
  const fixSize = size === "sheet" ? "text-[17px]" : "text-[15px]";
  return (
    <div className="flex flex-col gap-2">
      {dismissed && <p className="text-[12px] text-ink-soft">Set aside as not a mistake: out of every count.</p>}
      <p lang="ja" className={`j-klee leading-[1.6] ${fixSize} ${dismissed ? "opacity-60" : ""}`}>
        <span className="text-ink-soft line-through decoration-ink-soft/70">{note.quote}</span>
        <span aria-hidden="true" className="px-1.5 text-ink-soft">
          →
        </span>
        <span className="text-shu">{r.fix || "（削除）"}</span>
        {r.fixReading && r.fixReading !== r.fix && <span className="ml-2 text-[12px] text-ink-soft">{r.fixReading}</span>}
      </p>
      {r.explanation && <p className={`j-mincho text-ink ${size === "sheet" ? "text-[14px] leading-[1.75]" : "text-[13px] leading-[1.7]"}`}>{r.explanation}</p>}
      {note.attempt !== null && (
        <p className="text-[11px] text-ink-soft">
          <span lang="ja">あなたの直し：</span>
          <span lang="ja" className="j-klee text-[13px] text-ink">
            {note.attempt || "（削除）"}
          </span>{" "}
          {note.outcome === "self-fixed" ? <span className="text-moss">✓ 直せた</span> : <span className="text-shu-small">✗</span>}
        </p>
      )}
      <p className="text-[11px] text-ink-soft">Hint was: {note.hint}</p>
      <Tags tags={r.tags} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
        <AskLink onAsk={() => onAskTutor(note.id)} />
        {!dismissed && <MakeCard entryId={entryId} correctionId={note.id} saved={cardsSaved} enabled={cardsOpen} />}
        {r.queueable && !dismissed && !readOnly && (
          <button type="button" onClick={() => onQueue(note.id)} disabled={busy === "queue" || queued !== null} className={PAPER_LINK}>
            {busy === "queue" ? "…" : (queued ?? "単語帳へ")}
          </button>
        )}
        {!readOnly && (
          <button type="button" onClick={() => onDismiss(note.id, !dismissed)} disabled={busy === "dismiss"} className={PAPER_LINK} title={dismissed ? "Undo: it was a mistake" : "The tutor got this one wrong"}>
            <span lang="ja">{dismissed ? "戻す" : "間違いじゃない"}</span>
          </button>
        )}
      </div>
      {error && (
        <PaperError>
          <p>{error}</p>
        </PaperError>
      )}
    </div>
  );
}

function Tags({ tags }: { tags: { text: string; linked: boolean }[] }) {
  if (tags.length === 0) return null;
  return (
    <p className="flex flex-wrap gap-1.5">
      {tags.map((t) => (
        <span
          key={t.text}
          lang="ja"
          title={t.linked ? "In the library" : "Not in the library"}
          className={`rounded-full border px-2 py-0.5 text-[11px] ${t.linked ? "border-ai-ink/40 text-ai-ink" : "border-ink/20 text-ink-soft"}`}
        >
          {t.text}
        </span>
      ))}
    </p>
  );
}

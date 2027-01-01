"use client";

import "./tutor.css";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { presetsFor, selectionBefore } from "@/lib/chat-view";
import type { ChatSelection, ThreadSummary } from "@/lib/types";
import { ApprovalCard, LearnerBubble, SaveAsInsight, SaveAsNote, ToolCard, TutorText } from "./tutor-items";
import type { TutorPanelProps } from "./types";
import { useTutor } from "./use-tutor";

const PIN_SLACK_PX = 64;

/**
 * The tutor beside the page (docs/plans/11-journal-v2.md, "The tutor beside the page"). One
 * component, three frames: `panel` (a right column; the mount gives it its width and height),
 * `sheet` (a bottom sheet on a phone, 40% tall, drags to full, rides above the iOS keyboard)
 * and `page` (fills /chat). See app/_tutor/README.md for mounting it on an entry.
 */
export function TutorPanel(props: TutorPanelProps) {
  const { context, selection = null, about = null, onClearSelection, variant, onBack, onClose, showSwitcher = true, onSaveNote, sheetFrame } = props;
  const tutor = useTutor(props);
  const [draft, setDraft] = useState("");
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pinnedRef = useRef(true);

  // Keep the newest line in view unless the learner scrolled up to read.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [tutor.items]);
  useEffect(() => {
    pinnedRef.current = true;
  }, [tutor.threadId]);

  // A new selection from the page focuses the composer, so a question can follow at once.
  useEffect(() => {
    if (selection) inputRef.current?.focus({ preventScroll: true });
  }, [selection]);

  function submit(text: string) {
    const snapshot: ChatSelection | null = selection ? { ...selection } : null;
    if (!text.trim() || tutor.busy) return;
    pinnedRef.current = true;
    setDraft("");
    void tutor.send(text, snapshot, about);
    if (snapshot || about) onClearSelection?.();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter is a newline; never while an IME is composing (Japanese input).
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submit(draft);
    }
  }

  const lastTool = [...tutor.items].reverse().find((i) => i.kind === "tool");
  const awaiting = lastTool?.kind === "tool" && lastTool.state === "approval";
  const presets = presetsFor(!!context, selection);
  const title = tutor.thread?.title ?? "New thread";
  const liveId = tutor.busy ? tutor.items[tutor.items.length - 1]?.id : undefined;

  const body = (
    <>
      <Header
        title={title}
        contextLabel={context?.label ?? null}
        threads={tutor.threads}
        activeId={tutor.threadId}
        showSwitcher={showSwitcher}
        open={switcherOpen}
        onToggle={() => setSwitcherOpen((o) => !o)}
        onPick={(id) => {
          setSwitcherOpen(false);
          tutor.switchThread(id);
        }}
        onRename={tutor.threadId ? (t) => void tutor.rename(t) : undefined}
        onDelete={tutor.threadId ? () => void tutor.remove() : undefined}
        onBack={onBack}
        onClose={onClose}
      />

      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_SLACK_PX;
        }}
        className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain px-5 pt-3 pb-4"
        aria-live="polite"
        aria-busy={tutor.busy}
      >
        {tutor.loading && <p className="j-mincho text-[14px] text-ink-soft">読み込み中…</p>}
        {!tutor.loading && tutor.items.length === 0 && <EmptyState hasContext={!!context} />}
        {tutor.items.map((item) => {
          if (item.kind === "user") return <LearnerBubble key={item.id} item={item} />;
          if (item.kind === "assistant") {
            return (
              <div key={item.id} className="flex max-w-[94%] flex-col gap-1.5">
                <TutorText text={item.text} live={item.id === liveId} />
                {item.endOfReply && !tutor.busy && (
                  <div className="flex flex-wrap gap-1">
                    {onSaveNote && context?.kind === "journal_entry" && tutor.threadId && (
                      <SaveAsNote
                        key={`${tutor.threadId}:${item.id}`}
                        text={item.text}
                        onSave={(body) => onSaveNote({ threadId: tutor.threadId as string, body, selection: selectionBefore(tutor.items, item.id) })}
                      />
                    )}
                    <SaveAsInsight text={item.text} />
                  </div>
                )}
              </div>
            );
          }
          if (item.state === "approval") {
            return <ApprovalCard key={item.id} item={item} disabled={tutor.busy} onAnswer={(id, ok) => void tutor.answerApproval(id, ok)} />;
          }
          return <ToolCard key={item.id} item={item} onUndo={tutor.undo} />;
        })}
        {tutor.busy && tutor.items[tutor.items.length - 1]?.kind === "user" && (
          <p className="j-mincho text-[14px] text-ink-soft" aria-label="The tutor is thinking">
            考え中<span className="motion-safe:animate-pulse">…</span>
          </p>
        )}
        {tutor.error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-shu/30 bg-shu/5 px-3 py-2 text-[13px] text-shu">
            <p className="flex-1">{tutor.error}</p>
            <button type="button" onClick={tutor.dismissError} className="text-ink-soft hover:text-ink" aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-ink/12 px-3.5 pt-2 pb-[max(14px,env(safe-area-inset-bottom))]">
        {!awaiting && (
          <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]" role="group" aria-label="Suggested questions">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                disabled={tutor.busy}
                onClick={() => submit(p)}
                className="j-mincho h-8 shrink-0 rounded-full border border-ink/20 px-3 text-[12px] whitespace-nowrap text-ink hover:bg-paper-2 focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none disabled:opacity-50"
              >
                {p}
              </button>
            ))}
          </div>
        )}
        <form
          className="flex items-end gap-2 rounded-[22px] border border-ink/20 bg-paper py-1 pr-1 pl-3 focus-within:border-ink/40"
          onSubmit={(e) => {
            e.preventDefault();
            submit(draft);
          }}
        >
          {selection && (
            <button
              type="button"
              onClick={onClearSelection}
              aria-label={`Selected 「${selection.quote}」; tap to clear`}
              className="j-klee mb-[5px] inline-flex h-[26px] max-w-[45%] shrink-0 items-center gap-1 rounded-full bg-ai-ink/12 px-2 text-[13px] text-ai-ink"
            >
              <span className="truncate">「{selection.quote}」</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="shrink-0">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          )}
          <label className="flex min-w-0 flex-1">
            <span className="sr-only">Message the tutor</span>
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={awaiting ? "Approve or skip first, or ask something else…" : "聞きたいこと…"}
              className="field-sizing-content max-h-40 min-h-9 w-full resize-none border-0 bg-transparent py-[7px] text-[15px] leading-[1.45] text-ink outline-none placeholder:text-ink-soft/60"
            />
          </label>
          {tutor.busy ? (
            <button
              type="button"
              onClick={tutor.stop}
              aria-label="Stop"
              className="flex size-9 shrink-0 items-center justify-center rounded-full border border-ink/25 text-ink hover:bg-paper-2"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="5" y="5" width="14" height="14" rx="2" />
              </svg>
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Send"
              disabled={!draft.trim()}
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink text-paper hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-40"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          )}
        </form>
      </div>
    </>
  );

  if (variant === "sheet") return <Sheet onClose={onClose} frame={sheetFrame ?? null}>{body}</Sheet>;
  return (
    <section aria-label="Tutor" className={`flex h-full min-h-0 flex-col ${variant === "panel" ? "bg-paper-3" : "bg-paper"} text-ink`}>
      {body}
    </section>
  );
}

function EmptyState({ hasContext }: { hasContext: boolean }) {
  return (
    <div className="j-mincho m-auto flex max-w-[30ch] flex-col items-center gap-2 py-8 text-center text-ink-soft">
      <p className="text-[17px] text-ink">何でも聞いてください。</p>
      <p className="text-[13px] leading-relaxed">
        {hasContext
          ? "I have this entry open. Select a word or a sentence to ask about it, or ask about the whole entry."
          : "Ask about grammar, words, your weak spots or your plan. I can queue words, log insights and look things up for you."}
      </p>
    </div>
  );
}

function relativeDay(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return "今日";
  if (days === 1) return "昨日";
  if (days < 7) return `${days}日前`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

interface HeaderProps {
  title: string;
  contextLabel: string | null;
  threads: ThreadSummary[];
  activeId: string | null;
  showSwitcher: boolean;
  open: boolean;
  onToggle: () => void;
  onPick: (id: string | null) => void;
  onRename?: (title: string) => void;
  onDelete?: () => void;
  onBack?: () => void;
  onClose?: () => void;
}

function Header({ title, contextLabel, threads, activeId, showSwitcher, open, onToggle, onPick, onRename, onDelete, onBack, onClose }: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const iconButton =
    "flex size-9 shrink-0 items-center justify-center rounded-lg text-ink-soft hover:bg-paper-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none";
  const heading = (
    <span className="flex min-w-0 flex-col items-start">
      <span className="j-mincho truncate text-[14px] text-ink">
        先生 · <span lang="ja">{title}</span>
      </span>
      {contextLabel && <span className="truncate text-[11px] text-ink-soft">{contextLabel}</span>}
    </span>
  );

  return (
    <div className="relative border-b border-ink/10 px-3 py-2">
      <div className="flex items-center gap-1">
        {onBack && (
          <button type="button" onClick={onBack} aria-label="Back to threads" className={iconButton}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        )}
        {showSwitcher ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls="tutor-threads"
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 py-1 text-left hover:bg-paper-2 focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none"
          >
            {heading}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="shrink-0 text-ink-soft">
              <path d={open ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} />
            </svg>
          </button>
        ) : (
          <div className="min-w-0 flex-1 px-1.5 py-1">{heading}</div>
        )}
        {showSwitcher && <span className="shrink-0 px-1 text-[12px] text-ink-soft">{threads.length === 1 ? "1 thread" : `${threads.length} threads`}</span>}
        <button type="button" onClick={() => onPick(null)} aria-label="New thread" className={iconButton}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        {(onRename || onDelete) && (
          <button type="button" onClick={() => setMenuOpen((o) => !o)} aria-label="Thread options" aria-expanded={menuOpen} className={iconButton}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="1.6" />
              <circle cx="12" cy="12" r="1.6" />
              <circle cx="19" cy="12" r="1.6" />
            </svg>
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close the tutor" className={iconButton}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </div>

      {menuOpen && (
        <Popover onDismiss={() => setMenuOpen(false)} className="right-3 w-44">
          {onRename && (
            <MenuButton
              onClick={() => {
                setMenuOpen(false);
                const next = window.prompt("Rename this thread", title);
                if (next && next.trim()) onRename(next);
              }}
            >
              Rename
            </MenuButton>
          )}
          {onDelete && (
            <MenuButton
              danger
              onClick={() => {
                setMenuOpen(false);
                if (window.confirm("Delete this thread and its messages? What the tutor logged stays logged.")) onDelete();
              }}
            >
              Delete thread
            </MenuButton>
          )}
        </Popover>
      )}

      {open && showSwitcher && (
        <Popover onDismiss={onToggle} className="inset-x-3">
          <ul id="tutor-threads" className="max-h-72 overflow-y-auto py-1">
            <li>
              <MenuButton onClick={() => onPick(null)}>
                <span className="text-ai-ink">＋ New thread</span>
              </MenuButton>
            </li>
            {threads.map((t) => (
              <li key={t.id}>
                <MenuButton onClick={() => onPick(t.id)} current={t.id === activeId}>
                  <span lang="ja" className="min-w-0 flex-1 truncate">
                    {t.title}
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-soft">{relativeDay(t.lastMessageAt)}</span>
                </MenuButton>
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </div>
  );
}

function Popover({ children, onDismiss, className }: { children: ReactNode; onDismiss: () => void; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onDismiss();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onDismiss();
      }
    };
    // Registered on the next tick, so the click that opened it does not close it.
    const t = window.setTimeout(() => document.addEventListener("pointerdown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onDismiss]);
  return (
    <div ref={ref} className={`absolute top-full z-30 mt-1 overflow-hidden rounded-xl border border-ink/15 bg-paper-3 shadow-[0_8px_30px_rgba(43,38,34,.14)] ${className}`}>
      {children}
    </div>
  );
}

function MenuButton({ children, onClick, current, danger }: { children: ReactNode; onClick: () => void; current?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? "true" : undefined}
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none ${
        danger ? "text-shu" : "text-ink"
      } ${current ? "bg-paper-2" : ""}`}
    >
      {children}
    </button>
  );
}

/**
 * The phone frame: a bottom sheet at about 40% of the viewport that drags (or taps) to full
 * height. It follows `visualViewport`, so when the iOS keyboard opens the sheet sits on top of
 * it instead of behind it.
 */
function Sheet({ children, onClose, frame }: { children: ReactNode; onClose?: () => void; frame: { left: number; width: number } | null }) {
  const [full, setFull] = useState(false);
  const [viewport, setViewport] = useState<{ height: number; bottom: number } | null>(null);
  const dragFrom = useRef<number | null>(null);
  const dragged = useRef(false);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setViewport({ height: vv.height, bottom: Math.max(0, window.innerHeight - vv.height - vv.offsetTop) });
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  const keyboardOpen = (viewport?.bottom ?? 0) > 80;
  const available = viewport?.height ?? null;
  const style: CSSProperties = {
    ...(frame ? { left: frame.left, width: frame.width } : {}),
    bottom: viewport?.bottom ?? 0,
    height: full || keyboardOpen ? (available ? `${Math.round(available * 0.92)}px` : "92dvh") : available ? `${Math.round(available * 0.42)}px` : "42dvh",
  };

  return (
    <section
      aria-label="Tutor"
      style={style}
      className="tutor-sheet fixed inset-x-0 z-40 flex flex-col rounded-t-[18px] bg-paper-3 text-ink shadow-[0_-8px_30px_rgba(43,38,34,.12)]"
    >
      <button
        type="button"
        aria-label={full ? "Shrink the tutor" : "Expand the tutor"}
        onClick={() => {
          // A drag already decided; the click that ends it must not toggle back.
          if (dragged.current) dragged.current = false;
          else setFull((f) => !f);
        }}
        onPointerDown={(e) => {
          dragFrom.current = e.clientY;
          dragged.current = false;
        }}
        onPointerUp={(e) => {
          if (dragFrom.current === null) return;
          const dy = e.clientY - dragFrom.current;
          dragFrom.current = null;
          dragged.current = Math.abs(dy) > 40;
          if (dy < -40) setFull(true);
          else if (dy > 120 && !full) onClose?.();
          else if (dy > 40) setFull(false);
        }}
        className="flex h-6 shrink-0 touch-none items-center justify-center"
      >
        <span className="h-1 w-9 rounded-full bg-ink/25" />
      </button>
      {children}
    </section>
  );
}
